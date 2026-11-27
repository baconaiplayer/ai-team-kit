/**
 * AI 呼叫的額度守門（訂閱為主）。
 *
 * - 訂閱模式（預設）：用訂閱的 CLI 或本機模型（例：`claude -p`、Ollama），**不計金額、算次數**：每天、每月最多幾次（agent_ai_caps，沒有列＝預設值）。
 *   次數到了：今天停（規則型處理器照做），明天自動恢復；不送老闆（不是錢）。
 * - API 模式：專案明確打開（defineProject 的 ai.mode='api'）才有；照金額算，預設上限 0＝不准花。
 *   本月到上限才送決定人「加額度」（spend，L1，一個月一次）。新專案不退 API，要開得老闆點頭。
 * 每一次呼叫都記一列 agent_ai_calls（record），稽核與月報看得到用了多少。
 */
import type { AgentCore } from '../agentCore/core'
import type { Difficulty } from '../models'
import { tr, type Locale } from '../i18n'
import { M } from './messages'
import type { AiCapRow, Store } from '../store/types'
import { dayStartIso, monthStartIso, ymdIn } from '../time'

export const DEFAULT_DAY_CALLS = 200
export const DEFAULT_MONTH_CALLS = 4000

export interface AiGuardOptions {
  store: Store
  timezone: string
  mode?: 'subscription' | 'api'
  /** 沒有 agent_ai_caps 那一列時用的預設 */
  defaults?: Partial<Pick<AiCapRow, 'day_calls' | 'month_calls' | 'day_usd' | 'month_usd'>>
  /** 只算這一類用途（例：'team:'）；沒給算全部 */
  purposePrefix?: string
  /** 記帳時失敗原因的預設字用哪種語言（預設 zh-TW） */
  locale?: Locale
  now?: () => Date
}

/** guard.record 的內容（runner 回的 model／via／costUsd／difficulty／token 直接帶進來） */
export interface AiCallRecord {
  agentId: string
  purpose: string
  model?: string | null
  via?: 'subscription' | 'api'
  costUsd?: number
  difficulty?: Difficulty | null
  inputTokens?: number | null
  outputTokens?: number | null
  /** 結果有沒有用上（規劃器：拿到能用的計畫；其他：沒出錯就 true） */
  ok?: boolean | null
  /** 任務類型：只有照 difficulty.byType 分難度的呼叫（收件匣規劃器）才填 */
  taskType?: string | null
  /** 呼叫失敗的原因（有值＝ok false、不算額度） */
  error?: string | null
}

export type AiGuardReason = 'day_calls' | 'month_calls' | 'day_usd' | 'month_usd'

export function judgeUsage(
  u: { dayCalls: number; monthCalls: number; dayUsd: number; monthUsd: number },
  cap: Pick<AiCapRow, 'day_calls' | 'month_calls' | 'day_usd' | 'month_usd'>,
  mode: 'subscription' | 'api',
): { ok: boolean; reason?: AiGuardReason } {
  if (u.monthCalls >= cap.month_calls) return { ok: false, reason: 'month_calls' }
  if (u.dayCalls >= cap.day_calls) return { ok: false, reason: 'day_calls' }
  if (mode === 'api') {
    if (u.monthUsd >= cap.month_usd) return { ok: false, reason: 'month_usd' }
    if (u.dayUsd >= cap.day_usd) return { ok: false, reason: 'day_usd' }
  }
  return { ok: true }
}

export function createAiGuard(o: AiGuardOptions) {
  const mode = o.mode ?? 'subscription'
  const now = o.now ?? (() => new Date())
  const capOf = async (): Promise<AiCapRow> => {
    const month = `${ymdIn(o.timezone, now().getTime()).slice(0, 7)}-01`
    const row = await o.store.getAiCap(month).catch(() => null)
    return row ?? {
      month,
      day_calls: o.defaults?.day_calls ?? DEFAULT_DAY_CALLS,
      month_calls: o.defaults?.month_calls ?? DEFAULT_MONTH_CALLS,
      day_usd: o.defaults?.day_usd ?? 0,
      month_usd: o.defaults?.month_usd ?? 0,
    }
  }
  async function usage() {
    const t = now().getTime()
    const [day, month] = await Promise.all([
      o.store.countAiCalls({ since: dayStartIso(o.timezone, t), purposePrefix: o.purposePrefix }),
      o.store.countAiCalls({ since: monthStartIso(o.timezone, t), purposePrefix: o.purposePrefix }),
    ])
    return { dayCalls: day.calls, monthCalls: month.calls, dayUsd: day.usd, monthUsd: month.usd }
  }
  return {
    mode,
    usage,
    capOf,
    /** 這一刻能不能叫 AI。查失敗＝擋（訂閱模式下擋只是晚一點做，不會花錢） */
    async allowed(): Promise<{ ok: boolean; reason?: AiGuardReason }> {
      try {
        return judgeUsage(await usage(), await capOf(), mode)
      } catch {
        return { ok: false, reason: 'day_calls' }
      }
    },
    /**
     * 記一次呼叫（訂閱一律 0 元）。difficulty／token／ok／taskType 給用量週報與難度調整建議；
     * error 有值＝呼叫失敗（沒拿到回答）：記下來算成功率，但不算額度。
     */
    async record(p: AiCallRecord) {
      const via = p.via ?? (mode === 'api' ? 'api' : 'subscription')
      const failed = p.error != null
      await o.store.insertAiCall({
        agent_id: p.agentId, purpose: p.purpose, via, model: p.model ?? null, cost_usd: via === 'api' ? Math.max(0, Number(p.costUsd) || 0) : 0,
        difficulty: p.difficulty ?? null, input_tokens: p.inputTokens ?? null, output_tokens: p.outputTokens ?? null,
        ok: failed ? false : (p.ok ?? null), task_type: p.taskType ?? null, error: failed ? String(p.error).slice(0, 300) || tr(M, o.locale ?? 'zh-TW')('aiFailed') : null,
      }).catch(() => {})
    },
    /**
     * API 模式本月金額到上限：送決定人「本月再加額度」（spend，一個月有待確認就不重送）。訂閱模式什麼都不做。
     * 要有一位員工（預設 budget）的職位說明書列了 raise_ai_cap，而且 handler 已登記。
     */
    async requestRaiseIfNeeded(core: AgentCore, p: { agentId?: string; stepUsd?: number } = {}): Promise<string | null> {
      if (mode !== 'api') return null
      const u = await usage()
      const cap = await capOf()
      if (u.monthUsd < cap.month_usd) return null
      const pending = await o.store.listPendingApprovals(now().toISOString())
      if (pending.some((a) => a.action === 'raise_ai_cap' && (a.input as { month?: string } | null)?.month === cap.month)) return 'pending'
      const step = p.stepUsd ?? 30
      const r = await core.act(p.agentId ?? 'budget', 'raise_ai_cap', { month: cap.month, fromUsd: cap.month_usd, toUsd: cap.month_usd + step, spentUsd: u.monthUsd }, {
        summary: tr(M, core.project.locale)('raiseCap', { spent: u.monthUsd.toFixed(2), cap: cap.month_usd, step }),
        approvalTtlMs: 3 * 86_400_000,
      })
      return r.status === 'awaiting_approval' ? r.shortCode : r.status
    },
  }
}

export type AiGuard = ReturnType<typeof createAiGuard>
