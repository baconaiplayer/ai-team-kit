/**
 * PM 框架的純函式：版更節奏、未來 4 期、規劃書格式與解析、期末回顧、資深產品經理的檢查。
 *
 * 三位 PM（資深產品經理 pm 管開發 PM dev_pm、運營 PM ops_pm；專案可以再加別條線）：
 *   - 隨時有未來 PM_HORIZON（4）期規劃：最近 PM_FULL（2）期完整需求＋派工，後面的先寫主題與預計工作（rough），輪到時再細化。
 *   - 規則版本 PM_PLAN_RULES：規則改了（+1），還沒開工的完整規劃下一次每日檢查自動重寫。
 *   - 每期結束後追蹤回顧（預期 vs 實際），結論帶進下一期規劃。
 *   - 計畫除了「有沒有」還要「對不對」：專案註冊內容規則（planChecks），沒過退回重寫。
 * 版更日、錨點、時區、PRD 路徑、「已經有的東西」清單都是專案設定，這裡沒有寫死任何專案的資料。
 */
import { getLocale, tr, type Locale } from '../i18n'
import { mondayIn, zonedToUtc } from '../time'
import { M } from './messages'

export const PM_PLAN_RULES = 1
export const PM_HORIZON = 4
export const PM_FULL = 2
export type PlanLevel = 'full' | 'rough'

const DAY = 86_400_000

export interface PlanSlot {
  /** 期別：開發線＝版本代號 vYYYY.MM.DD；營運線＝那週週一日期 */
  period: string
  /** 版更日或週一（專案時區的日期） */
  date: string
  index: number
  level: PlanLevel
}

export interface CadenceOptions {
  /** 第一個版更日 YYYY-MM-DD（之後每 days 天一版） */
  anchor: string
  days?: number
  /** 版更幾點上線（專案時區） */
  releaseHour?: number
  timezone: string
  /** 錯誤訊息的語言（預設 getLocale()） */
  locale?: Locale
}

export const versionOf = (date: string) => `v${date.replace(/-/g, '.')}`

export function createCadence(o: CadenceOptions) {
  const t = tr(M, o.locale ?? getLocale())
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.anchor)) throw new Error(t('badAnchor', { s: o.anchor }))
  const days = o.days ?? 14
  const hour = o.releaseHour ?? 4
  const slotDate = (k: number) => new Date(Date.parse(`${o.anchor}T00:00:00Z`) + k * days * DAY).toISOString().slice(0, 10)
  const releaseAt = (date: string) => {
    const [y, m, d] = date.split('-').map(Number)
    return zonedToUtc(o.timezone, y, m, d, hour)
  }
  function firstFuture(now: number): number {
    for (let k = 0; k < 5000; k++) if (releaseAt(slotDate(k)) > now) return k
    throw new Error(t('noNextRelease'))
  }
  return {
    days,
    releaseHour: hour,
    releaseAt,
    /** 要規劃的版本：最近一個還沒到的版更日（已經在開發、要上了）之後的 n 個；前 full 個完整、其餘粗 */
    horizon(now = Date.now(), n = PM_HORIZON, full = PM_FULL): PlanSlot[] {
      const k0 = firstFuture(now)
      return Array.from({ length: n }, (_, i) => {
        const date = slotDate(k0 + 1 + i)
        return { period: versionOf(date), date, index: i, level: i < full ? 'full' : 'rough' }
      })
    },
    /** 最近一個還沒到的版更日 */
    upcoming(now = Date.now()): { period: string; date: string } {
      const date = slotDate(firstFuture(now))
      return { period: versionOf(date), date }
    },
    slotAfter(date: string): { period: string; date: string } {
      const d = new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
      return { period: versionOf(d), date: d }
    },
  }
}

export type Cadence = ReturnType<typeof createCadence>

/** 營運線的未來 n 週（期別＝週一日期）：本週起，或從 startDate 那週起（例：上線那週之前不排） */
export function weekHorizon(o: { timezone: string; now?: number; startDate?: string; n?: number; full?: number }): PlanSlot[] {
  const now = o.now ?? Date.now()
  const m0 = Date.parse(`${mondayIn(o.timezone, now)}T00:00:00Z`)
  const s0 = o.startDate ? Date.parse(`${mondayIn(o.timezone, Date.parse(`${o.startDate}T12:00:00Z`))}T00:00:00Z`) : m0
  const start = Math.max(m0, s0)
  return Array.from({ length: o.n ?? PM_HORIZON }, (_, i) => {
    const date = new Date(start + i * 7 * DAY).toISOString().slice(0, 10)
    return { period: date, date, index: i, level: i < (o.full ?? PM_FULL) ? 'full' : 'rough' }
  })
}

// ───────────────────────────── 規劃書 ─────────────────────────────

export const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n)

export function extractJson(raw: string): Record<string, unknown> | null {
  try {
    const j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '')
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export interface PlanItem {
  title: string
  why: string
  /** 開發線：範圍（前台、後台…，專案設定）；營運線：交給誰（員工 id） */
  owner: string
  size: 'S' | 'M' | 'L'
  detail: string
  /** 預期效果（一句話，盡量有數字） */
  expected: string
  /** 估計要花多少（專案幣別）；0＝不花。有花錢的那件先送決定人 */
  spend: number
  /** 會動到客人的錢或權益；是的話送決定人 */
  touches_customers: boolean
}

export interface PmPlan {
  /** 哪一條線：dev（開發）｜ops（營運）｜專案自己加的 */
  line: string
  period: string
  date: string
  level: PlanLevel
  rules: number
  theme: string
  data_summary: string
  goals: string[]
  items: PlanItem[]
  /** 原創點子（每期至少 1 個） */
  ideas: { title: string; why: string; expected: string }[]
  /** PRD 這期要改哪幾節 */
  prd_updates: string[]
  created_at?: string
}

export function parsePmPlan(
  raw: string,
  meta: { line: string; slot: Pick<PlanSlot, 'period' | 'date' | 'level'>; dataSummary?: string; owners: readonly string[]; defaultOwner?: string },
): PmPlan | null {
  const j = extractJson(raw)
  if (!j) return null
  const level = meta.slot.level
  const owners = meta.owners
  const items = (Array.isArray(j.items) ? j.items : []).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const owner = String(o.owner ?? o.area ?? '')
    return {
      title: clip(o.title, 60), why: clip(o.why, 300), detail: clip(o.detail, 1000), expected: clip(o.expected, 200),
      owner: owners.includes(owner) ? owner : (meta.defaultOwner ?? owners[0] ?? ''),
      size: (['S', 'M', 'L'].includes(String(o.size)) ? o.size : 'M') as PlanItem['size'],
      spend: Math.max(0, Math.round(Number(o.spend ?? o.spend_twd) || 0)),
      touches_customers: o.touches_customers === true,
    }
  }).filter((i) => i.title.length >= 4 && (level === 'rough' || i.detail.length >= 10)).slice(0, 8)
  const ideas = (Array.isArray(j.ideas) ? j.ideas : []).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    return { title: clip(o.title, 60), why: clip(o.why, 300), expected: clip(o.expected, 200) }
  }).filter((i) => i.title.length >= 4).slice(0, 4)
  const theme = clip(j.theme, 30)
  if (!theme || !items.length) return null
  return {
    line: meta.line, period: meta.slot.period, date: meta.slot.date, level, rules: PM_PLAN_RULES, theme,
    data_summary: (meta.dataSummary ?? '').slice(0, 1500), items, ideas,
    goals: (Array.isArray(j.goals) ? j.goals : []).map((g) => clip(g, 120)).filter(Boolean).slice(0, 5),
    prd_updates: (Array.isArray(j.prd_updates) ? j.prd_updates : []).map((g) => clip(g, 160)).filter(Boolean).slice(0, 6),
  }
}

/** 派工去重鍵：期別＋標題（去標點空白） */
export const planTaskKey = (period: string, title: string) => `${period}|${title.replace(/[\s「」『』（）()【】，,。．.、：:！!？?]/g, '').toLowerCase()}`

/** 這一格要不要（重新）規劃：沒有、規則舊了、要完整但現在是粗的 */
export function needsPlanning(have: Pick<PmPlan, 'rules' | 'level'> | null, slot: Pick<PlanSlot, 'level'>, rules = PM_PLAN_RULES): 'missing' | 'stale' | 'refine' | null {
  if (!have) return 'missing'
  if ((have.rules ?? 1) < rules) return 'stale'
  if (slot.level === 'full' && (have.level ?? 'full') === 'rough') return 'refine'
  return null
}

/** 內容規則：計畫「對不對」（專案註冊；回問題清單，空＝過） */
export type PlanCheck = (plan: PmPlan) => string[]

/** 預設的內容規則：完整規劃至少一件、要有原創點子、每件寫了預期 */
export function defaultPlanChecks(locale: Locale = 'zh-TW'): PlanCheck[] {
  const t = tr(M, locale)
  return [
    (p) => (p.level === 'full' && !p.ideas.length ? [t('checkIdea')] : []),
    (p) => (p.level === 'full' ? p.items.filter((i) => !i.expected).map((i) => t('checkExpected', { s: i.title })) : []),
  ]
}
export const DEFAULT_PLAN_CHECKS: PlanCheck[] = defaultPlanChecks('zh-TW')

export function checkPlan(plan: PmPlan, checks: PlanCheck[] = DEFAULT_PLAN_CHECKS, locale: Locale = 'zh-TW'): string[] {
  const out: string[] = []
  for (const c of checks) {
    try {
      out.push(...c(plan))
    } catch (e) {
      out.push(tr(M, locale)('checkError', { s: (e as Error).message }))
    }
  }
  return out
}

// ───────────────────────────── 期末回顧 ─────────────────────────────

export type Verdict = 'hit' | 'partial' | 'miss' | 'unknown'
export interface ReviewItem { title: string; expected: string; actual: string; verdict: Verdict; note: string }
export interface PeriodReview {
  line: string
  period: string
  date: string
  written_at: string
  summary: string
  items: ReviewItem[]
  next_actions: string[]
  data_summary: string
}

export const reviewKey = (period: string) => `review:${period}`
export const planKey = (period: string) => `plan:${period}`
export const REVIEW_AFTER_DAYS = 3
export const REVIEW_MAX_PER_RUN = 2
export const REVIEW_LOOKBACK_DAYS = 45

/**
 * 這一期可以回顧的時間：營運線（週）＝那週結束；開發線（版本）＝版更上線後 REVIEW_AFTER_DAYS 天（讓數據累積）。
 * releaseAt 給版更日幾點上線（cadence.releaseAt）；沒給當 00:00 UTC。
 */
export function reviewDueAt(kind: 'week' | 'release', date: string, releaseAt?: (date: string) => number): number {
  if (kind === 'week') return Date.parse(`${date}T00:00:00Z`) + 7 * DAY
  return (releaseAt ? releaseAt(date) : Date.parse(`${date}T00:00:00Z`)) + REVIEW_AFTER_DAYS * DAY
}

/** 該回顧、還沒回顧的期別（舊的先，一次最多 max） */
export function duePeriods(
  kind: 'week' | 'release',
  plans: Pick<PmPlan, 'period' | 'date' | 'level' | 'items'>[],
  have: Set<string>,
  now = Date.now(),
  max = REVIEW_MAX_PER_RUN,
  releaseAt?: (date: string) => number,
) {
  return plans
    .filter((p) => p.period && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && (p.level ?? 'full') === 'full' && (p.items?.length ?? 0) > 0)
    .filter((p) => !have.has(p.period))
    .filter((p) => { const due = reviewDueAt(kind, p.date, releaseAt); return now >= due && now - due <= REVIEW_LOOKBACK_DAYS * DAY })
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, max)
}

const VERDICTS: Verdict[] = ['hit', 'partial', 'miss', 'unknown']
export const VERDICT_LABEL: Record<Verdict, string> = { hit: '有效', partial: '部分有效', miss: '沒效', unknown: '看不出來' }
export const VERDICT_LABEL_EN: Record<Verdict, string> = { hit: 'Worked', partial: 'Partly worked', miss: 'Did not work', unknown: 'Unclear' }
export const verdictLabel = (v: Verdict, locale: Locale = 'zh-TW') => (locale === 'en' ? VERDICT_LABEL_EN : VERDICT_LABEL)[v]

export function parseReview(raw: string, meta: { line: string; period: string; date: string }, planTitles: string[], dataSummary: string, nowIso = new Date().toISOString(), locale: Locale = 'zh-TW'): PeriodReview | null {
  const j = extractJson(raw)
  if (!j) return null
  const summary = clip(j.summary, 600)
  if (!summary) return null
  const got = (Array.isArray(j.items) ? j.items : []).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const v = String(o.verdict ?? '')
    return { title: clip(o.title, 80), expected: clip(o.expected, 200), actual: clip(o.actual, 300), verdict: (VERDICTS.includes(v as Verdict) ? v : 'unknown') as Verdict, note: clip(o.note, 300) }
  }).filter((i) => i.title)
  const norm = (s: string) => s.replace(/[\s「」『』（）()【】，,。．.、：:！!？?]/g, '').toLowerCase()
  const items: ReviewItem[] = planTitles.length
    ? planTitles.map((t) => got.find((g) => norm(g.title) === norm(t)) ?? got.find((g) => norm(g.title).includes(norm(t)) || norm(t).includes(norm(g.title))) ?? { title: t, expected: '', actual: tr(M, locale)('noData'), verdict: 'unknown' as Verdict, note: '' })
        .map((i, k) => ({ ...i, title: planTitles[k] }))
    : got
  return {
    line: meta.line, period: meta.period, date: meta.date, written_at: nowIso, summary, items: items.slice(0, 10),
    next_actions: (Array.isArray(j.next_actions) ? j.next_actions : []).map((a) => clip(a, 160)).filter(Boolean).slice(0, 5),
    data_summary: dataSummary.slice(0, 1500),
  }
}

export function hitRate(r: Pick<PeriodReview, 'items'>): { hit: number; partial: number; miss: number; unknown: number; rate: number | null } {
  const c = { hit: 0, partial: 0, miss: 0, unknown: 0 }
  for (const i of r.items) c[i.verdict]++
  const known = c.hit + c.partial + c.miss
  return { ...c, rate: known ? Math.round(((c.hit + c.partial * 0.5) / known) * 100) : null }
}

export const REVIEW_PLAN_RULE = '規則：沒效的不要換個說法再做一次，要換做法或放棄；有效的加碼或延伸；看不出來的先補量得到的方法；「下一期要調整」照做。'
export const REVIEW_PLAN_RULE_EN = tr(M, 'en')('reviewRule')

/** 規劃時帶進去的「上一期回顧」 */
export function reviewContext(reviews: PeriodReview[], n = 2, locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  const list = [...reviews].filter((r) => r?.period && r.summary).sort((a, b) => b.date.localeCompare(a.date)).slice(0, n)
  if (!list.length) return ''
  const lines = list.map((r) => {
    const h = hitRate(r)
    const bad = r.items.filter((i) => i.verdict === 'miss').map((i) => i.title)
    const good = r.items.filter((i) => i.verdict === 'hit').map((i) => i.title)
    return [
      t('rvPeriod', { p: r.period, s: r.summary }),
      h.rate != null ? t('rvHits', h) : '',
      good.length ? t('rvGood', { s: good.join(t('listSep')) }) : '',
      bad.length ? t('rvBad', { s: bad.join(t('listSep')) }) : '',
      r.next_actions.length ? t('rvNext', { s: r.next_actions.join(t('semiSep')) }) : '',
    ].filter(Boolean).join('\n')
  })
  return t('rvHead', { s: lines.join('\n---\n'), rule: t('reviewRule') })
}

// ───────────────────────────── 資深產品經理的檢查 ─────────────────────────────

export interface PmLine {
  /** 負責這條線的 PM 員工 id */
  agentId: string
  label: string
  /** 應該要有的 4 期 */
  expected: Pick<PlanSlot, 'period' | 'level'>[]
  /** 現在存的規劃 */
  plans: Pick<PmPlan, 'period' | 'date' | 'level' | 'items' | 'rules'>[]
  /** 到期超過一天還沒回顧的期別 */
  dueReviews: string[]
  /** 營運線：有花錢或動客人權益的大活動要跟版更日錯開 */
  isOps?: boolean
}

export interface PmTeamIssue { pm: string; kind: 'missing' | 'review' | 'clash' | 'content'; text: string }

export function findPmTeamIssues(i: { lines: PmLine[]; releaseDates: string[]; releaseAt?: (date: string) => number; contentProblems?: Record<string, string[]>; locale?: Locale }): PmTeamIssue[] {
  const t = tr(M, i.locale ?? 'zh-TW')
  const out: PmTeamIssue[] = []
  for (const l of i.lines) {
    const have = new Map(l.plans.map((p) => [p.period, p]))
    const missing = l.expected.filter((e) => { const h = have.get(e.period); return !h || (e.level === 'full' && h.level === 'rough') })
    if (missing.length) out.push({ pm: l.agentId, kind: 'missing', text: t('issueMissing', { label: l.label, n: l.expected.length, missing: missing.length, list: missing.map((m) => t('issueMissingItem', { p: m.period, need: m.level === 'full' ? t('needFull') : t('needRough') })).join(t('listSep')) }) })
    if (l.dueReviews.length) out.push({ pm: l.agentId, kind: 'review', text: t('issueReview', { label: l.label, s: l.dueReviews.join(t('listSep')) }) })
    const cp = i.contentProblems?.[l.agentId] ?? []
    if (cp.length) out.push({ pm: l.agentId, kind: 'content', text: t('issueContent', { label: l.label, s: cp.slice(0, 4).join(t('semiSep')) }) })
    if (l.isOps) {
      for (const p of l.plans) {
        const a = Date.parse(`${p.date}T00:00:00Z`)
        const big = (p.items ?? []).filter((x) => (x.spend ?? 0) > 0 || x.touches_customers)
        if (!big.length) continue
        const hit = i.releaseDates.filter((d) => { const t = i.releaseAt ? i.releaseAt(d) : Date.parse(`${d}T00:00:00Z`); return t >= a && t < a + 7 * DAY })
        if (hit.length) out.push({ pm: l.agentId, kind: 'clash', text: t('issueClash', { label: l.label, p: p.period, big: big.map((x) => x.title).slice(0, 3).join(t('listSep')), dates: hit.join(t('listSep')) }) })
      }
    }
  }
  return out
}
