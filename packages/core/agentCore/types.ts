/**
 * AI 團隊制度層的型別。
 *
 * 職位說明書（AgentRole）是程式碼設定，專案放在自己的 agents/<id>.ts；資料庫 aiteam.agent_roles 只是鏡像（syncRoles）。
 * 核心 act() 每次動手前照這份設定查：總開關 → 紅線 → 每日上限 → 預算 → 等級（五種授權一律 L1）。
 */
import type { DecisionType } from '../owner/text'

/** 動作的權限等級：L3 全自動｜L2 自動＋告知（可撤回）｜L1 決定人同意才執行｜L0 只有老闆 */
export type ActionLevel = 'L0' | 'L1' | 'L2' | 'L3'

/** 員工現況：live 已有｜partial 雛形｜planned 待建 */
export type AgentStage = 'live' | 'partial' | 'planned'

export interface AgentRole {
  /** 員工 id（任務、權限、預算、紀錄都用它），小寫英數與底線 */
  id: string
  title: string
  department: string
  /** 上級的員工 id；'owner'＝老闆 */
  reportsTo: string
  /** 職責（人看的字，白話、不放技術用語） */
  duties: string[]
  kpis: string[]
  /** 上班時間：一個排程一條（人看的字） */
  schedule: string[]
  /** 能讀的資料 */
  reads: string[]
  /** 能用的工具（動作名）與等級。沒列＝不准做 */
  tools: Record<string, ActionLevel>
  /** 每日上限 { 動作名: 次數 }；沒列＝不限（照樣計數） */
  dailyCaps: Record<string, number>
  /** 月預算（專案幣別）。0 時花錢的動作被擋、記 wishlist */
  budgetMonth: number
  /** 這位員工自己加的紅線；核心紅線與專案紅線一律另外合併進來，不用寫 */
  redLines?: string[]
  /** 總開關的 key。查不到＝關 */
  flagKey: string
  /** sync 時開關沒這列就照這個值插 */
  enabledByDefault: boolean
  stage: AgentStage
  notes?: string
}

/** 執行時給 handler 的脈絡 */
export interface HandlerContext {
  agentId: string
  taskId: string
  action: string
  level: ActionLevel
  approvalId?: string
  ref?: ActionRef
  /** 花錢的動作：這次預估（已預留）的金額 */
  estimatedCost?: number
}

/** 登記過的「手」：act() 與 approve() 都呼叫同一支 run */
export interface ActionHandler<I = unknown, R = unknown> {
  /**
   * 這個動作屬於五種授權的哪一種；null＝不屬於（團隊自己做）。**一定要宣告**（沒宣告就不准登記、也不准執行），
   * 除非專案 actionOwnerTypes 或核心分類已經列了這個動作名。costs: true 一律算 spend。
   */
  ownerType?: DecisionType | null
  /** 這個動作會花錢：屬於 spend、要給預估金額（estimatedCost），執行前從預算原子預留 */
  costs?: boolean
  run: (input: I, ctx: HandlerContext) => Promise<R>
  /** 能撤的才給：把 run 做的事反過來 */
  revert?: (input: I, result: R, ctx: HandlerContext) => Promise<unknown>
  summarize?: (input: I) => string
  describeRevert?: (input: I, result: R) => string
  /** 做完但其實沒發生任何事時回 true：L2 的「已做」告知就不送（失敗照送） */
  nothingHappened?: (result: R) => boolean
}

export interface ActionRef {
  type: string
  id: string
}

export type NotifyKind = 'approval' | 'done' | 'failed' | 'approved' | 'approve_failed' | 'rejected'
export interface NotifyMeta { agentId: string; kind: NotifyKind }
/** 通知出口：專案接 LINE、Email 或什麼都不做；推不推由專案自己的開關決定，核心不靜音 */
export type Notify = (text: string, meta?: NotifyMeta) => Promise<void> | void

export interface ActContext {
  /** 掛在哪張任務底下；沒給就自動建一張 type 'adhoc'（核心自己收尾） */
  taskId?: string
  ref?: ActionRef
  /** 給決定人看的一句話 */
  summary?: string
  /** 這次用的通知出口；沒給就用專案的 notify */
  notify?: Notify
  /** 花錢的動作：預估金額（一定要給、要 > 0；執行前從本月預算預留，做完照實際金額 result.cost 多退少補） */
  estimatedCost?: number
  wish?: { want: string; expected?: string }
  /** 決定人在後台親自按的：不看員工總開關，其餘照走。by 一定要是專案的決定人，不是就擋 */
  ownerOverride?: { by: string }
  /** L1 待確認的有效期（毫秒）；沒給＝專案設定（預設 24 小時） */
  approvalTtlMs?: number
  approvalMessage?: (shortCode: string, expiresAt: string) => string
  doneMessage?: (actionId: number, result: unknown) => string
}

export type BlockReason =
  | 'unknown_agent'
  | 'unknown_action'
  | 'flag_off'
  | 'red_line'
  | 'daily_cap'
  | 'budget'
  | 'no_permission'
  /** L1 但不屬於要老闆授權的種類：不建待確認，交回團隊（改派、補工具或直接做） */
  | 'not_owner_matter'
  /** handler 沒宣告 ownerType、專案與核心分類也沒列：不知道算不算五種授權，一律不執行 */
  | 'owner_type_undeclared'

export type ActResult =
  | { status: 'done'; actionId: number; taskId: string; result: unknown }
  | { status: 'failed'; actionId: number; taskId: string; error: string }
  | { status: 'awaiting_approval'; approvalId: string; shortCode: string; taskId: string; expiresAt: string; ownerType: string }
  | { status: 'blocked'; reason: BlockReason; taskId?: string; actionId?: number; detail?: string }

export type TaskStatus = 'todo' | 'doing' | 'awaiting_approval' | 'done' | 'failed' | 'cancelled'

export interface CreateTaskInput {
  createdBy: string
  assignee: string
  type: string
  title: string
  payload?: Record<string, unknown>
  ref?: ActionRef
  start?: boolean
  dueHours?: number
  priority?: 'normal' | 'urgent'
  parentTaskId?: string
}
