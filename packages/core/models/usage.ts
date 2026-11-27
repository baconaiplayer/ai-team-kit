/**
 * AI 用量報表與難度調整建議（純統計，不花 AI）。
 *
 *   const r = await usageReport(store, { since, until })   // 照難度、模型、員工、任務類型：次數、成功率、token、金額
 *   const s = difficultyTuning(r, { current: project.difficulty })   // 只給建議，不自動改
 *   usageWeeklyLines(r, s)                                   // 週報那一段（每天摘要週一那天會帶）
 *
 * 成功率（ok）：收件匣規劃器＝拿到能用的計畫；其他＝呼叫沒出錯。舊資料（0009 之前）ok 是 null，不算進成功率。
 * 建議怎麼套：專案改 aiteam.config.ts 的 difficulty.byType（例：byType: { faq_reply: 'standard' }），核心不會自己改。
 */
import type { Store } from '../store/types'
import { tr, type Locale } from '../i18n'
import { M } from './messages'
import { CORE_DIFFICULTY_BY_TYPE, DIFFICULTIES, harder, isDifficulty, type Difficulty, type DifficultyRules } from './index'

export interface UsageBucket {
  calls: number
  /** 有用上 */
  ok: number
  /** 失敗（呼叫出錯，或規劃器拿到的回答不能用） */
  failed: number
  /** 舊資料、不知道有沒有用上 */
  unknown: number
  /** ok ÷（ok＋failed）；沒有可算的是 null */
  okRate: number | null
  inputTokens: number
  outputTokens: number
  costUsd: number
}

export type DifficultyKey = Difficulty | 'unknown'

export interface UsageReport {
  since: string
  until: string
  total: UsageBucket
  /** light → standard → heavy →（舊資料）unknown，沒有呼叫的不列 */
  byDifficulty: (UsageBucket & { difficulty: DifficultyKey })[]
  /** 次數多的在前 */
  byModel: (UsageBucket & { model: string })[]
  /** 用最多的員工（金額、再看次數），最多 topAgents 位 */
  byAgent: (UsageBucket & { agentId: string })[]
  /** 任務類型 × 難度（只有收件匣規劃器的呼叫有任務類型）：難度調整建議用 */
  byTaskType: (UsageBucket & { taskType: string; difficulty: DifficultyKey })[]
}

const emptyBucket = (): UsageBucket => ({ calls: 0, ok: 0, failed: 0, unknown: 0, okRate: null, inputTokens: 0, outputTokens: 0, costUsd: 0 })

type Row = Awaited<ReturnType<Store['listAiCalls']>>[number]

function add(b: UsageBucket, r: Row) {
  b.calls++
  if (r.ok === true) b.ok++
  else if (r.ok === false || r.error) b.failed++
  else b.unknown++
  b.inputTokens += Number(r.input_tokens) || 0
  b.outputTokens += Number(r.output_tokens) || 0
  b.costUsd += Number(r.cost_usd) || 0
}

function done<T extends UsageBucket>(b: T): T {
  const known = b.ok + b.failed
  b.okRate = known ? Math.round((b.ok / known) * 1000) / 1000 : null
  b.costUsd = Math.round(b.costUsd * 10000) / 10000
  return b
}

const diffOf = (v: unknown): DifficultyKey => (isDifficulty(v) ? v : 'unknown')
const DIFF_ORDER: DifficultyKey[] = [...DIFFICULTIES, 'unknown']

/** 期間 [since, until) 的 AI 用量；until 沒給＝到現在 */
export async function usageReport(store: Store, q: { since: string; until?: string; topAgents?: number; locale?: Locale }): Promise<UsageReport> {
  const until = q.until ?? new Date().toISOString()
  const rows = await store.listAiCalls({ since: q.since, until })
  const total = emptyBucket()
  const byDiff = new Map<DifficultyKey, UsageBucket & { difficulty: DifficultyKey }>()
  const byModel = new Map<string, UsageBucket & { model: string }>()
  const byAgent = new Map<string, UsageBucket & { agentId: string }>()
  const byType = new Map<string, UsageBucket & { taskType: string; difficulty: DifficultyKey }>()
  const get = <K, V>(m: Map<K, V>, k: K, mk: () => V): V => {
    let v = m.get(k)
    if (!v) m.set(k, (v = mk()))
    return v
  }
  for (const r of rows) {
    const d = diffOf(r.difficulty)
    add(total, r)
    add(get(byDiff, d, () => ({ ...emptyBucket(), difficulty: d })), r)
    const model = r.model ?? tr(M, q.locale ?? 'zh-TW')('noAnswer')
    add(get(byModel, model, () => ({ ...emptyBucket(), model })), r)
    add(get(byAgent, r.agent_id, () => ({ ...emptyBucket(), agentId: r.agent_id })), r)
    if (r.task_type) add(get(byType, `${r.task_type}\u0000${d}`, () => ({ ...emptyBucket(), taskType: r.task_type!, difficulty: d })), r)
  }
  return {
    since: q.since,
    until,
    total: done(total),
    byDifficulty: DIFF_ORDER.filter((d) => byDiff.has(d)).map((d) => done(byDiff.get(d)!)),
    byModel: [...byModel.values()].map(done).sort((a, b) => b.calls - a.calls || b.costUsd - a.costUsd || a.model.localeCompare(b.model)),
    byAgent: [...byAgent.values()].map(done).sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls || a.agentId.localeCompare(b.agentId)).slice(0, q.topAgents ?? 5),
    byTaskType: [...byType.values()].map(done).sort((a, b) => a.taskType.localeCompare(b.taskType) || DIFF_ORDER.indexOf(a.difficulty) - DIFF_ORDER.indexOf(b.difficulty)),
  }
}

// ─────────────────────────────── 難度調整建議 ───────────────────────────────

export interface TuningRules {
  /** 專案現在的分難度規則（已經改過的就不再建議） */
  current?: DifficultyRules
  /** light／standard 失敗率到這個比例就建議升一級（預設 0.3） */
  failRate?: number
  /** 升級建議至少要幾次（預設 10） */
  minSamples?: number
  /** heavy 成功率到這個比例就建議試著降成 standard（預設 0.95） */
  downgradeOkRate?: number
  /** 降級建議至少要幾次（預設 20；降級怕做壞，要多一點樣本） */
  downgradeMinSamples?: number
}

export interface TuningSuggestion {
  taskType: string
  from: Difficulty
  to: Difficulty
  kind: 'upgrade' | 'downgrade'
  /** 依據的那一級：次數（有成功／失敗紀錄的）與比例 */
  samples: number
  rate: number
  /** 給人看的一句 */
  text: string
}

const pct = (n: number) => `${Math.round(n * 100)}%`

/**
 * 從用量報表找出「這種任務分錯難度」：簡單／一般那一級常失敗 → 建議升；困難那一級幾乎都成功 → 建議試著降。
 * 只給建議（週報裡列），不自動改；專案照建議改 difficulty.byType。一種任務類型最多一則（升級優先）。
 */
export function difficultyTuning(report: Pick<UsageReport, 'byTaskType'>, rules: TuningRules = {}, locale: Locale = 'zh-TW'): TuningSuggestion[] {
  const m = tr(M, locale)
  const failRate = rules.failRate ?? 0.3
  const minSamples = rules.minSamples ?? 10
  const keepRate = rules.downgradeOkRate ?? 0.95
  const downMin = rules.downgradeMinSamples ?? 20
  const mapped = { ...CORE_DIFFICULTY_BY_TYPE, ...(rules.current?.byType ?? {}) }
  const byType = new Map<string, Partial<Record<Difficulty, UsageBucket>>>()
  for (const b of report.byTaskType) {
    if (!isDifficulty(b.difficulty)) continue
    const m = byType.get(b.taskType) ?? {}
    m[b.difficulty] = b
    byType.set(b.taskType, m)
  }
  const out: TuningSuggestion[] = []
  for (const [taskType, lv] of [...byType.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const known = (b?: UsageBucket) => (b ? b.ok + b.failed : 0)
    // 用次數直接算（1 - okRate 會有浮點誤差，20% 變 19.99…%）
    const failShare = (b: UsageBucket) => b.failed / known(b)
    const failing = (['standard', 'light'] as const).find((d) => known(lv[d]) >= minSamples && failShare(lv[d]!) >= failRate - 1e-9)
    if (failing) {
      const to = harder(failing)
      const now = mapped[taskType]
      // 已經改到 to 以上（報表是改之前的資料）就不再建議
      if (now && DIFFICULTIES.indexOf(now) >= DIFFICULTIES.indexOf(to)) continue
      const b = lv[failing]!
      const rate = Math.round(failShare(b) * 1000) / 1000
      out.push({ taskType, from: failing, to, kind: 'upgrade', samples: known(b), rate, text: m('tuneUp', { type: taskType, from: failing, rate: pct(rate), n: known(b), to }) })
      continue
    }
    const h = lv.heavy
    if (h && known(h) >= downMin && h.ok / known(h) >= keepRate - 1e-9) {
      const now = mapped[taskType]
      if (now && now !== 'heavy') continue // 已經改掉了
      out.push({ taskType, from: 'heavy', to: 'standard', kind: 'downgrade', samples: known(h), rate: h.okRate!, text: m('tuneDown', { type: taskType, rate: pct(h.okRate!), n: known(h) }) })
    }
  }
  return out
}

// ─────────────────────────────── 週報文字 ───────────────────────────────

const LABEL_KEY = { light: 'uLight', standard: 'uStandard', heavy: 'uHeavy', unknown: 'uUnknown' } as const
const tok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
const usd = (n: number) => (n > 0 ? `US$${n.toFixed(2)}` : '')

/** 週報的 AI 用量那一段（短、中文）；期間沒有呼叫回空陣列 */
export function usageWeeklyLines(r: UsageReport, suggestions: TuningSuggestion[] = [], o: { label?: string; locale?: Locale } = {}): string[] {
  if (!r.total.calls) return []
  const m = tr(M, o.locale ?? 'zh-TW')
  const parts = (...xs: string[]) => xs.filter(Boolean).join(m('listSep'))
  const rateText = (b: UsageBucket) => (b.okRate == null ? '' : m('okRate', { s: pct(b.okRate) }))
  const t = r.total
  const lines = [
    m('head', { label: o.label ?? m('usageLabel'), s: parts(m('calls', { n: t.calls }), rateText(t), usd(t.costUsd), t.inputTokens || t.outputTokens ? m('tokens', { i: tok(t.inputTokens), o: tok(t.outputTokens) }) : '') }),
    m('byDiff', { s: r.byDifficulty.map((b) => m('diffItem', { label: m(LABEL_KEY[b.difficulty]), n: b.calls, rate: b.okRate == null ? '' : pct(b.okRate) })).join(m('listSep')) }),
    m('byModel', { s: r.byModel.slice(0, 3).map((b) => `${b.model} ${parts(m('calls', { n: b.calls }), usd(b.costUsd))}`).join(m('itemSep')) }),
    m('byAgent', { s: r.byAgent.slice(0, 3).map((b) => `${b.agentId} ${parts(m('calls', { n: b.calls }), usd(b.costUsd))}`).join(m('itemSep')) }),
  ]
  if (suggestions.length) {
    lines.push(m('tuneHead'))
    for (const s of suggestions.slice(0, 5)) lines.push(m('bullet', { s: s.text }))
  }
  return lines
}

/** 整段文字版（給 CLI 或專案自己的週報用） */
export function usageWeeklyText(r: UsageReport, suggestions: TuningSuggestion[] = [], locale: Locale = 'zh-TW'): string {
  return usageWeeklyLines(r, suggestions, { locale }).join('\n') || tr(M, locale)('noCalls')
}
