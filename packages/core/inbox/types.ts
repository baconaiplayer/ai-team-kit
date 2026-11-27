/**
 * 收件匣的型別：任務出路、AI 規劃器的計畫、處理器的脈絡、注入的 AI 呼叫。
 */
import type { Difficulty } from '../models'
import type { ActContext, AgentRole } from '../agentCore/types'
import type { TaskRow } from '../store/types'
import type { DecisionMeta } from '../owner/text'

export type Notify = NonNullable<ActContext['notify']>

/** 收件匣看到的任務（就是 agent_tasks 那一列；payload 一定是物件或 null） */
export type InboxTask = Omit<TaskRow, 'payload'> & { payload: Record<string, unknown> | null }

export type Escalation = { at: string; from: string; to: string; reason: string; note?: string; [k: string]: unknown }

/**
 * 任務的出路（老闆的規則：不准退回、略過、不做）：
 *   done 做完｜awaiting 送決定人｜blocked_cto 缺工具、等技術長補｜waiting_child 拆小、等子任務｜
 *   waiting_dev 要寫程式、排進本機開發｜handed 營運長改派｜retry 下一場再試｜failed 失敗（連 3 次交營運長）｜
 *   needs_owner 團隊做不了、也沒有「按同意就會執行」的後續動作 → 任務結束成 failed（result.needs_owner）並通報老闆（不算做完）
 */
export type StepOutcome =
  | { kind: 'done'; summary: string; actionId?: number; result?: unknown }
  | { kind: 'awaiting'; shortCode: string; summary: string }
  | { kind: 'blocked_cto'; ctoTaskId: string; summary: string }
  | { kind: 'waiting_child'; childId: string; to: string; summary: string }
  | { kind: 'waiting_dev'; summary: string }
  | { kind: 'handed'; to: string; summary: string }
  | { kind: 'retry'; error: string }
  | { kind: 'failed'; error: string }
  | { kind: 'needs_owner'; summary: string }

export type Plan =
  | { plan: 'act'; action: string; input: Record<string, unknown>; summary?: string }
  | { plan: 'delegate'; to: string; title: string; detail?: string; difficulty?: Difficulty }
  | { plan: 'owner'; proposal: string; reason?: string; followup?: { action: string; input: Record<string, unknown> }; decision?: DecisionMeta }
  | { plan: 'gap'; tool: string; need: string; kind?: 'view' | 'code' }
  | { plan: 'close'; summary: string }

export type ActOpts = Pick<ActContext, 'estimatedCost' | 'wish' | 'approvalTtlMs' | 'approvalMessage'>

export interface HandlerCtx {
  role: AgentRole
  task: InboxTask
  notify?: Notify
  /** 用自己的權限做一件事（act），結果轉成出路 */
  runAct: (action: string, input: Record<string, unknown>, summary?: string, opts?: ActOpts) => Promise<StepOutcome>
  /** 送決定人（escalate_to_owner，L1，3 天有效；不屬於五種的自動分流） */
  escalate: (proposal: string, reason?: string, followup?: { action: string; input: Record<string, unknown> }, decision?: DecisionMeta) => Promise<StepOutcome>
  /** 照計畫做 */
  exec: (plan: Plan) => Promise<StepOutcome>
  /** 交給 AI 規劃器（extra＝補充說明） */
  plan: (extra?: string) => Promise<StepOutcome>
  /** 產出送出前的檢查（專案註冊的事實檢查器＋決定紀錄的 check 欄位） */
  checkOutput: (o: { text: string; kind?: string }) => Promise<OutputCheckResult>
}

export type Handler = (ctx: HandlerCtx) => Promise<StepOutcome>

/**
 * 注入的 AI 呼叫（訂閱或 API、任何一家都行；測試一律用假的）。
 * difficulty：這件事的難度（light／standard／heavy），用 createModelRouter 就照難度挑模型（各家都能混用）。
 * tier：舊的兩段（fast 先、不行再 strong），沒照難度挑模型的 runner 看這個就好。回 via／costUsd 給額度守門記帳；
 * difficulty（實際用的那一級）、inputTokens／outputTokens（接頭有回才給）記進用量報表。
 */
export type AiRunner = (req: {
  agentId: string
  purpose: string
  system: string
  user: string
  tier: 'fast' | 'strong'
  difficulty?: Difficulty
  maxTokens?: number
}) => Promise<{ text: string; model?: string; via?: 'subscription' | 'api'; costUsd?: number; difficulty?: Difficulty; inputTokens?: number; outputTokens?: number }>

export interface OutputCheckResult {
  ok: boolean
  problems: string[]
}

/** 產出檢查器（K2-5：checkOutput 掛鉤；專案註冊事實檢查，決定紀錄的 check 欄位也走這裡） */
export interface OutputChecker {
  check(o: { text: string; kind?: string; agentId: string; taskId?: string; action?: string }): Promise<OutputCheckResult>
}

/** 規劃時帶進去的上下文（員工記憶＋決定紀錄）；有字數上限 */
export interface ContextProvider {
  contextFor(role: AgentRole, task: InboxTask): Promise<string>
  learnFromTask?(task: InboxTask, out: StepOutcome): Promise<number>
}
