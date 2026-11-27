/**
 * 績效框架：部門 KPI（每週算）、每週工作計劃、每月考核。只用 aiteam 的表算核心角色的 KPI，業務 KPI 由專案自己加。
 *
 * - KPI 定義 KpiDef：負責員工、方向（higher／lower／zero／cap／growth）、起始目標、衝刺、天花板地板、compute（用 Store 算一週）。
 *   算不出來回 actual null（「沒有資料」，不計分、不編數字）。
 * - 達成率不封頂；連兩週達標下週目標自動往上調（ratchet），**只升不降**。
 * - 每週計劃（planWeek）：每位上班中的員工 3～5 件，每件對到他負責的 KPI 或職責，至少一件往上衝（stretch）；週五對帳（reviewWeek）。
 * - 每月考核（reviewMonth）：KPI 60%＋工作表現 40%（沒 KPI 的只看工作）、S～D；連兩個月 A 以上建議升權、D 建議收緊（只回建議，升權照制度送待確認）。
 * 結果都存 agent_settings（agent kpi：week:<週一>:<kpi>、target:<kpi>、plan:<週一>:<員工>、review:<月>:<員工>）。不呼叫 AI。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import { INBOX_TOOLS } from '../agentCore/inbox'
import type { AgentRole } from '../agentCore/types'
import type { Store } from '../store/types'
import { mondayIn, zonedToUtc } from '../time'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export type KpiUnit = 'pct' | 'count' | 'hours' | 'days'
export type KpiDirection = 'higher' | 'lower' | 'zero' | 'cap' | 'growth'
export interface KpiWindow { ws: string; we: string; monday: string }

export interface KpiDef {
  key: string
  department: string
  agents: string[]
  label: string
  unit: KpiUnit
  direction: KpiDirection
  target: number
  stretch: number
  ceiling?: number
  floor?: number
  zeroUnit?: number
  how: string
  compute: (store: Store, w: KpiWindow) => Promise<{ actual: number | null; sample: number; note?: string }>
}

export type KpiStatus = 'beat_stretch' | 'met' | 'below' | 'no_data'
export const STATUS_LABEL: Record<KpiStatus, string> = { beat_stretch: '超越衝刺', met: '達標', below: '未達標', no_data: '沒有資料' }
export const STATUS_LABEL_EN: Record<KpiStatus, string> = { beat_stretch: 'beat stretch', met: 'met', below: 'below target', no_data: 'no data' }
export const statusLabel = (s: KpiStatus, locale: Locale = 'zh-TW') => (locale === 'en' ? STATUS_LABEL_EN : STATUS_LABEL)[s]

const r1 = (n: number) => Math.round(n * 10) / 10

export function meets(direction: KpiDirection, actual: number, target: number): boolean {
  return direction === 'higher' || direction === 'growth' ? actual >= target : actual <= target
}

export function achievementPct(def: Pick<KpiDef, 'direction' | 'zeroUnit'>, actual: number, target: number, streak = 0): number {
  switch (def.direction) {
    case 'higher': return target > 0 ? r1((actual / target) * 100) : actual > 0 ? 200 : 100
    case 'lower': return target > 0 ? r1(Math.min(200, (target / Math.max(actual, target * 0.5)) * 100)) : actual <= 0 ? 100 : 0
    case 'zero': return actual <= 0 ? 100 + 10 * Math.max(0, streak - 1) : r1(100 / (1 + actual / (def.zeroUnit ?? 1)))
    case 'cap': return actual <= target ? 100 : r1((target / actual) * 100)
    case 'growth': return r1(100 + (actual - target))
  }
}

export function statusOf(def: Pick<KpiDef, 'direction'>, actual: number | null, target: number, stretch: number, streak: number): KpiStatus {
  if (actual == null) return 'no_data'
  if (!meets(def.direction, actual, target)) return 'below'
  if (def.direction === 'zero') return streak >= stretch ? 'beat_stretch' : 'met'
  if (def.direction === 'cap') return 'met'
  return meets(def.direction, actual, stretch) ? 'beat_stretch' : 'met'
}

const roundFor = (def: Pick<KpiDef, 'unit'>, n: number) => (def.unit === 'count' ? Math.round(n) : r1(n))

/** 連兩週達標後下週的目標；回 null＝不動（zero／cap 不調、到天花板地板停、永遠不自動調降） */
export function ratchet(def: Pick<KpiDef, 'direction' | 'unit' | 'ceiling' | 'floor'>, target: number, stretch: number, last2: [number, number], locale: Locale = 'zh-TW'): { target: number; stretch: number; reason: string } | null {
  const [a, b] = last2
  const t = tr(M, locale)
  if (!meets(def.direction, a, target) || !meets(def.direction, b, target)) return null
  if (def.direction === 'higher') {
    const ceil = def.ceiling ?? Infinity
    if (target >= ceil) return null
    const next = roundFor(def, Math.min(ceil, Math.max(target * 1.1, Math.min(a, b), target + (def.unit === 'count' ? 1 : 0))))
    if (next <= target) return null
    const ns = roundFor(def, Math.min(ceil, Math.max(stretch, Number.isFinite(ceil) ? next + (ceil - next) / 2 : next * 1.2)))
    return { target: next, stretch: Math.max(next, ns), reason: t('ratchet', { a, b, target, next }) }
  }
  if (def.direction === 'lower') {
    const floor = def.floor ?? 0
    if (target <= floor) return null
    const next = roundFor(def, Math.max(floor, Math.min(target * 0.9, Math.max(a, b))))
    if (next >= target) return null
    return { target: next, stretch: Math.min(next, roundFor(def, Math.max(floor, Math.min(stretch, next * 0.8)))), reason: t('ratchet', { a, b, target, next }) }
  }
  if (def.direction === 'growth') {
    const next = r1(Math.min(50, Math.max(target + 2, Math.min(a, b))))
    if (next <= target) return null
    return { target: next, stretch: r1(Math.max(stretch, next + 10)), reason: t('ratchetGrowth', { a, b, target, next }) }
  }
  return null
}

// ───────────────────────────── 核心角色的 KPI ─────────────────────────────

const inWeek = (iso: string | null, w: KpiWindow) => !!iso && iso >= w.ws && iso < w.we

export const CORE_KPIS: KpiDef[] = [
  {
    key: 'task_on_time', department: '高層', agents: ['coo'], label: '任務準時率', unit: 'pct', direction: 'higher', target: 85, stretch: 95, ceiling: 100,
    how: '這週做完的任務裡，在期限內做完的比例（不含系統自己開的 adhoc）',
    compute: async (s, w) => {
      const done = (await s.listTasks({ status: ['done'], notTypes: ['adhoc'], limit: 5000 })).filter((t) => inWeek(t.finished_at, w) && t.due_at)
      if (!done.length) return { actual: null, sample: 0 }
      return { actual: r1((done.filter((t) => t.finished_at! <= t.due_at!).length / done.length) * 100), sample: done.length }
    },
  },
  {
    key: 'tool_turnaround', department: '技術部', agents: ['cto'], label: '補工具平均時數', unit: 'hours', direction: 'lower', target: 48, stretch: 24, floor: 4,
    how: '這週結案的補工具任務，從開單到結案平均幾小時',
    compute: async (s, w) => {
      const rows = (await s.listTasks({ type: 'build_tool', status: ['done'], limit: 2000 })).filter((t) => inWeek(t.finished_at, w))
      if (!rows.length) return { actual: null, sample: 0 }
      return { actual: r1(rows.reduce((a, t) => a + (Date.parse(t.finished_at!) - Date.parse(t.created_at)) / 3600_000, 0) / rows.length), sample: rows.length }
    },
  },
  {
    key: 'ci_fix_open', department: '技術部', agents: ['cto', 'qa_ops'], label: '還開著的測試修正單', unit: 'count', direction: 'zero', target: 0, stretch: 2, zeroUnit: 1,
    how: '這週結束時還沒修好的 ci_fix 張數（目標 0；衝刺＝連續幾週都 0）',
    compute: async (s) => {
      const open = await s.listTasks({ type: 'ci_fix', status: ['todo', 'doing'], limit: 500 })
      return { actual: open.length, sample: 1 }
    },
  },
  {
    key: 'pm_horizon', department: '產品部', agents: ['pm', 'dev_pm', 'ops_pm'], label: '未來 4 期排滿率', unit: 'pct', direction: 'higher', target: 100, stretch: 100, ceiling: 100,
    how: '開發線與營運線各存了幾期規劃（各 4 期算滿）',
    compute: async (s) => {
      const dev = (await s.listSettings('dev_pm', 'plan:')).length
      const ops = (await s.listSettings('ops_pm', 'plan:')).length
      return { actual: r1(((Math.min(4, dev) + Math.min(4, ops)) / 8) * 100), sample: 1 }
    },
  },
  {
    key: 'action_success', department: '稽核室', agents: [], label: '員工動作成功率', unit: 'pct', direction: 'higher', target: 90, stretch: 97, ceiling: 100,
    how: '這週員工實際執行的動作裡，沒失敗、沒被撤回的比例',
    compute: async (s, w) => {
      const acts = (await s.listActions({ since: w.ws })).filter((a) => a.created_at < w.we && a.status !== 'rejected')
      if (!acts.length) return { actual: null, sample: 0 }
      return { actual: r1((acts.filter((a) => a.status === 'done').length / acts.length) * 100), sample: acts.length }
    },
  },
]

/** 核心 KPI 的英文名稱、部門、算法說明（key 與算法不變） */
const CORE_KPI_EN: Record<string, Pick<KpiDef, 'department' | 'label' | 'how'>> = {
  task_on_time: { department: 'Leadership', label: 'On-time task rate', how: 'Share of tasks finished this week that were done before their due time (excluding system adhoc tasks)' },
  tool_turnaround: { department: 'Engineering', label: 'Average hours to build a tool', how: 'Average hours from open to close for tool-building tasks closed this week' },
  ci_fix_open: { department: 'Engineering', label: 'Open test-fix tickets', how: 'Number of ci_fix tickets still open at the end of the week (target 0; stretch = how many weeks in a row at 0)' },
  pm_horizon: { department: 'Product', label: 'Next 4 periods planned', how: 'How many periods of plans the dev line and ops line each have saved (4 each is full)' },
  action_success: { department: 'Audit', label: 'Agent action success rate', how: 'Share of actions agents ran this week that did not fail and were not undone' },
}

/** 照語言取核心 KPI */
export function coreKpis(locale: Locale = 'zh-TW'): KpiDef[] {
  return locale === 'en' ? CORE_KPIS.map((d) => ({ ...d, ...(CORE_KPI_EN[d.key] ?? {}) })) : CORE_KPIS
}

// ───────────────────────────── 週與月 ─────────────────────────────

export function weekWindow(tz: string, ms: number): KpiWindow {
  const monday = mondayIn(tz, ms)
  const [y, m, d] = monday.split('-').map(Number)
  const ws = zonedToUtc(tz, y, m, d)
  return { monday, ws: new Date(ws).toISOString(), we: new Date(ws + 7 * 86_400_000).toISOString() }
}

export interface KpiWeekRow { key: string; week: string; actual: number | null; sample: number; target: number; stretch: number; achievement: number | null; status: KpiStatus; streak: number; note?: string }

export type Grade = 'S' | 'A' | 'B' | 'C' | 'D'
export const GRADE_DESC: Record<Grade, string> = { S: '遠超目標', A: '超過目標', B: '達到目標', C: '還差一點', D: '明顯落後' }
export const GRADE_DESC_EN: Record<Grade, string> = { S: 'far above target', A: 'above target', B: 'on target', C: 'a little short', D: 'clearly behind' }
export const gradeDesc = (g: Grade, locale: Locale = 'zh-TW') => (locale === 'en' ? GRADE_DESC_EN : GRADE_DESC)[g]
export function gradeOf(total: number): Grade {
  if (total >= 120) return 'S'
  if (total >= 100) return 'A'
  if (total >= 85) return 'B'
  if (total >= 70) return 'C'
  return 'D'
}

export interface PlanItem { title: string; kpi_key: string | null; done_criterion: string; kind: 'keep' | 'stretch'; status?: 'open' | 'done' | 'partial' | 'missed'; note?: string }

export function createTeamPerformance(o: { core: AgentCore; kpis?: KpiDef[]; now?: () => Date }) {
  const core = o.core
  const store = core.store
  const tz = core.project.timezone
  const lang = core.project.locale
  const t = tr(M, lang)
  const defs = o.kpis ?? coreKpis(lang)
  const now = o.now ?? (() => new Date())
  const get = async <T>(key: string): Promise<T | null> => ((await store.getSetting('kpi', key))?.value as unknown as T) ?? null
  const set = (key: string, v: unknown) => store.setSetting('kpi', key, toJson(v), 'kpi')

  async function currentTarget(def: KpiDef): Promise<{ target: number; stretch: number }> {
    return (await get<{ target: number; stretch: number }>(`target:${def.key}`)) ?? { target: def.target, stretch: def.stretch }
  }

  /** 算一週（預設這週）。上一週結算時順便 ratchet */
  async function computeWeek(ms = now().getTime()): Promise<KpiWeekRow[]> {
    const w = weekWindow(tz, ms)
    const prevW = weekWindow(tz, Date.parse(w.ws) - 86_400_000)
    const out: KpiWeekRow[] = []
    for (const def of defs) {
      const { target, stretch } = await currentTarget(def)
      let r: { actual: number | null; sample: number; note?: string }
      try { r = await def.compute(store, w) } catch (e) { r = { actual: null, sample: 0, note: t('computeFailed', { msg: (e as Error).message }) } }
      const prev = await get<KpiWeekRow>(`week:${prevW.monday}:${def.key}`)
      const streak = def.direction === 'zero' && r.actual != null && r.actual <= 0 ? (prev?.actual === 0 ? (prev.streak ?? 1) + 1 : 1) : 0
      const status = statusOf(def, r.actual, target, stretch, streak)
      const row: KpiWeekRow = { key: def.key, week: w.monday, actual: r.actual, sample: r.sample, target, stretch, achievement: r.actual == null ? null : achievementPct(def, r.actual, target, streak), status, streak, ...(r.note ? { note: r.note } : {}) }
      await set(`week:${w.monday}:${def.key}`, row)
      out.push(row)
      // 這週跟上週都達標 → 下週目標往上調（只升不降）
      if (prev && prev.actual != null && r.actual != null) {
        const nx = ratchet(def, target, stretch, [prev.actual, r.actual], lang)
        if (nx) await set(`target:${def.key}`, { target: nx.target, stretch: nx.stretch, reason: nx.reason, at: now().toISOString() })
      }
    }
    return out
  }

  const workTools = (r: AgentRole) => Object.entries(r.tools).filter(([k, lv]) => lv !== 'L0' && !(k in INBOX_TOOLS)).map(([k]) => k)

  /** 每週一：替每位上班中的員工排 3～5 件，每件對到 KPI 或職責，至少一件往上衝 */
  async function planWeek(ms = now().getTime()): Promise<Record<string, PlanItem[]>> {
    const w = weekWindow(tz, ms)
    const plans: Record<string, PlanItem[]> = {}
    for (const role of core.allRoles()) {
      if (!(await core.isAgentEnabled(role))) continue
      if (await get(`plan:${w.monday}:${role.id}`)) continue
      const mine = defs.filter((d) => d.agents.includes(role.id))
      const items: PlanItem[] = []
      for (const d of mine.slice(0, 3)) {
        const cur = await currentTarget(d)
        items.push({ title: t('keepTitle', { label: d.label, target: cur.target }), kpi_key: d.key, done_criterion: `${d.label}${d.direction === 'higher' ? '≥' : '≤'} ${cur.target}`, kind: 'keep', status: 'open' })
      }
      for (const duty of role.duties.slice(0, Math.max(0, 3 - items.length))) items.push({ title: duty.slice(0, 60), kpi_key: null, done_criterion: t('dutyDone'), kind: 'keep', status: 'open' })
      const st = mine[0]
      items.push(st
        ? { title: t('stretchTitle', { label: st.label, n: (await currentTarget(st)).stretch }), kpi_key: st.key, done_criterion: t('stretchDone', { label: st.label }), kind: 'stretch', status: 'open' }
        : { title: t('improveTitle', { duty: role.duties[0]?.slice(0, 30) ?? t('ownWork') }), kpi_key: null, done_criterion: t('improveDone'), kind: 'stretch', status: 'open' })
      plans[role.id] = items.slice(0, 5)
      await set(`plan:${w.monday}:${role.id}`, plans[role.id])
      if (core.getRole(role.id)) await core.createTask({ createdBy: 'coo', assignee: role.id, type: 'weekly_plan', title: t('planTitle', { monday: w.monday }), payload: { items: plans[role.id] }, start: true, dueHours: 24 * 5 })
    }
    return plans
  }

  /** 週五對帳：對到 KPI 的看這週數字，對到職責的看這週有沒有做事 */
  async function reviewWeek(ms = now().getTime()): Promise<Record<string, PlanItem[]>> {
    const w = weekWindow(tz, ms)
    const out: Record<string, PlanItem[]> = {}
    for (const role of core.allRoles()) {
      const plan = await get<PlanItem[]>(`plan:${w.monday}:${role.id}`)
      if (!plan) continue
      const acts = (await store.listActions({ agentId: role.id, since: w.ws })).filter((a) => a.created_at < w.we && a.status === 'done')
      const tools = new Set(workTools(role))
      for (const it of plan) {
        if (it.kpi_key) {
          const row = await get<KpiWeekRow>(`week:${w.monday}:${it.kpi_key}`)
          const ok = it.kind === 'stretch' ? row?.status === 'beat_stretch' : row?.status === 'met' || row?.status === 'beat_stretch'
          it.status = ok ? 'done' : row?.status === 'no_data' ? 'partial' : 'missed'
          it.note = row ? t('rowNote', { status: statusLabel(row.status, lang), actual: String(row.actual ?? '—') }) : t('notYet')
        } else {
          const did = acts.some((a) => tools.has(a.action) || a.action.startsWith('dev_'))
          it.status = did ? 'done' : 'missed'
          it.note = did ? t('didWork') : t('noWork')
        }
      }
      out[role.id] = plan
      await set(`plan:${w.monday}:${role.id}`, plan)
    }
    return out
  }

  /** 每月考核：上個月每一週的 KPI 平均 60%＋工作表現 40%（計劃完成、任務準時、動作成功） */
  async function reviewMonth(month: string): Promise<Record<string, { kpi: number | null; work: number | null; total: number | null; grade: Grade | null; suggest: 'promote' | 'tighten' | null }>> {
    const [y, m] = month.split('-').map(Number)
    const ms0 = zonedToUtc(tz, y, m, 1)
    const ms1 = zonedToUtc(tz, m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1)
    const mondays: string[] = []
    for (let t = ms0; t < ms1; t += 7 * 86_400_000) mondays.push(weekWindow(tz, t).monday)
    const out: Record<string, { kpi: number | null; work: number | null; total: number | null; grade: Grade | null; suggest: 'promote' | 'tighten' | null }> = {}
    const tasks = await store.listTasks({ status: ['done'], notTypes: ['adhoc'], limit: 10000 })
    const acts = (await store.listActions({ since: new Date(ms0).toISOString() })).filter((a) => a.created_at < new Date(ms1).toISOString() && a.status !== 'rejected')
    for (const role of core.allRoles()) {
      const ach: number[] = []
      for (const d of defs.filter((x) => x.agents.includes(role.id))) for (const mo of [...new Set(mondays)]) {
        const r = await get<KpiWeekRow>(`week:${mo}:${d.key}`)
        if (r?.achievement != null) ach.push(r.achievement)
      }
      const parts: number[] = []
      const plans = (await Promise.all([...new Set(mondays)].map((mo) => get<PlanItem[]>(`plan:${mo}:${role.id}`)))).flat().filter(Boolean) as PlanItem[]
      if (plans.length) parts.push((plans.reduce((a, p) => a + (p.status === 'done' ? 1 : p.status === 'partial' ? 0.5 : 0), 0) / plans.length) * 100 + Math.min(20, plans.filter((p) => p.kind === 'stretch' && p.status === 'done').length * 5))
      const mine = tasks.filter((t) => t.assignee === role.id && t.finished_at && t.finished_at >= new Date(ms0).toISOString() && t.finished_at < new Date(ms1).toISOString() && t.due_at)
      if (mine.length) parts.push((mine.filter((t) => t.finished_at! <= t.due_at!).length / mine.length) * 100)
      const ma = acts.filter((a) => a.agent_id === role.id)
      if (ma.length) parts.push((ma.filter((a) => a.status === 'done').length / ma.length) * 100)
      const kpi = ach.length ? r1(ach.reduce((a, b) => a + b, 0) / ach.length) : null
      const work = parts.length ? r1(parts.reduce((a, b) => a + b, 0) / parts.length) : null
      const total = kpi != null && work != null ? r1(kpi * 0.6 + work * 0.4) : kpi ?? work
      const grade = total == null ? null : gradeOf(total)
      const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
      const prev = await get<{ grade: Grade | null }>(`review:${prevMonth}:${role.id}`)
      const suggest = grade && ['S', 'A'].includes(grade) && prev?.grade && ['S', 'A'].includes(prev.grade) ? 'promote' : grade === 'D' ? 'tighten' : null
      out[role.id] = { kpi, work, total, grade, suggest }
      if (total != null) await set(`review:${month}:${role.id}`, out[role.id])
    }
    return out
  }

  return { computeWeek, planWeek, reviewWeek, reviewMonth, currentTarget, defs }
}

export type TeamPerformance = ReturnType<typeof createTeamPerformance>
