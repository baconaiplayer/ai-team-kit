/**
 * 資料庫存取介面（注入）。核心不寫死任何連線、表名或 SDK：專案把一個實作 Store 的物件交給 createAgentCore()。
 *
 * - 記憶體版（./memory.ts，測試與本機試跑用）＋ Postgres 版（./pg.ts，`pg` 套件；Supabase 用 service role 的資料庫連線）。
 * - 表放在 schema `aiteam`（migrations/aiteam/*.sql），欄位名跟這裡的 Row 一致。
 * - 兩個版本跑同一套測試（tests/helpers/harness.ts 的 forEachStore；KIT_TEST_PG_URL 有設才跑 Postgres 版）。
 *
 * 每個方法都是「一件事」的粒度（不是通用查詢建構器），pg 實作照 migration 的函數與條件更新寫就好：
 *   dailyCountTry ＝ aiteam.agent_daily_count_try()；addBudgetWish／addBudgetSpent ＝ aiteam.agent_budget_wish()／agent_budget_add_spent()；
 *   updateTask(ifStatus)、updateApprovalIfPending ＝ 帶狀態條件的 UPDATE（撞單不會做兩次）。
 */
import type { ActionLevel, TaskStatus } from '../agentCore/types'

export type Json = Record<string, unknown> | unknown[] | string | number | boolean | null

export interface FlagRow {
  key: string
  enabled: boolean
  /** on｜off｜maintenance；null 視同跟 enabled 一樣 */
  state: string | null
}

export interface RoleRow {
  id: string
  title: string
  department: string
  reports_to: string
  duties: string
  kpis: string[]
  schedule: string
  reads: string[]
  tools: Record<string, ActionLevel>
  daily_caps: Record<string, number>
  budget_month: number
  red_lines: string[]
  flag_key: string
  enabled_by_default: boolean
  stage: string
  notes: string | null
  tool_labels: Record<string, string>
  synced_at: string
}

export interface TaskRow {
  id: string
  created_by: string
  assignee: string
  type: string
  title: string
  payload: Json
  status: TaskStatus
  result: Json
  ref_type: string | null
  ref_id: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  due_at: string | null
  priority: 'normal' | 'urgent'
  origin_assignee: string | null
  parent_task_id: string | null
  inbox_at: string | null
  escalations: unknown[]
  attempts: number
  last_error: string | null
  /** 卡在誰：cto（等技術長補工具）｜dev（等本機開發）｜child（等子任務）；有值＝收件匣不規劃、不算逾期 */
  blocked_on: 'cto' | 'dev' | 'child' | null
}

export type NewTaskRow = Omit<TaskRow, 'id' | 'created_at' | 'inbox_at' | 'escalations' | 'attempts' | 'last_error' | 'finished_at' | 'result' | 'blocked_on'> & {
  blocked_on?: TaskRow['blocked_on']
}

/** listTasks 的條件（全部 AND；沒給的不限） */
export interface TaskQuery {
  ids?: string[]
  status?: TaskStatus[]
  assignee?: string
  type?: string
  types?: string[]
  notTypes?: string[]
  /** null＝blocked_on IS NULL；字串＝等於 */
  blockedOn?: TaskRow['blocked_on']
  parentTaskId?: string
  /** true＝收件匣接手過（inbox_at 有值）；false＝沒有 */
  inboxed?: boolean
  dueBefore?: string
  createdBefore?: string
  createdAfter?: string
  refType?: string
  refId?: string
  /** payload @> 這份（只比第一層的字串、數字、布林） */
  payloadContains?: Record<string, string | number | boolean>
  /** payload 有這個鍵 */
  payloadHas?: string
  /** inbox＝緊急先、期限近先｜created_desc｜created_asc（預設） */
  order?: 'inbox' | 'created_desc' | 'created_asc'
  limit?: number
}

export interface TaskUpdateGuard {
  ifStatus?: TaskStatus
  ifAttempts?: number
}

export interface SettingRow {
  agent_id: string
  key: string
  value: Json
  updated_by: string | null
  task_id: string | null
  updated_at: string
}

export interface AiCallRow {
  agent_id: string
  /** 用途（team:inbox:<員工>、team:memory…） */
  purpose: string
  /** subscription＝訂閱（不計金額）｜api */
  via: 'subscription' | 'api'
  model: string | null
  cost_usd: number
  /** 實際用的難度（light／standard／heavy）；0009 才有，舊資料是 null */
  difficulty?: 'light' | 'standard' | 'heavy' | null
  /** 回報的 token 數（接頭有回才有） */
  input_tokens?: number | null
  output_tokens?: number | null
  /** 結果有沒有用上（規劃器：拿到能用的計畫；其他：沒出錯）；null＝舊資料、不知道 */
  ok?: boolean | null
  /** 任務類型（只有照 difficulty.byType 分難度的呼叫才填，給難度調整建議用） */
  task_type?: string | null
  /** 呼叫失敗（每個模型都掛了）的原因；有值的不算額度（沒拿到回答） */
  error?: string | null
}

export interface AiCapRow {
  month: string
  day_calls: number
  month_calls: number
  day_usd: number
  month_usd: number
}

/** 本機開發佇列：payload.dev 的狀態 */
export interface DevState {
  state: 'queued' | 'building' | 'committed' | 'failed'
  queued_at?: string
  claimed_at?: string
  heartbeat_at?: string
  worker?: string
  attempts?: number
  fails?: number
  commit?: string
  summary?: string
  files?: string[]
  committed_at?: string
  error?: string | null
  failed_at?: string
  live_at?: string
}

/** devClaim 回給工人的那一張 */
export interface DevJob {
  id: string
  type: string
  title: string
  tool: string | null
  need: string | null
  for_agent: string | null
  for_task: string | null
  fails: number
  last_error: string | null
  payload: Json
  parent: { id: string; title: string; assignee: string; detail: string | null } | null
}

export interface LocalJobRow {
  id: number
  kind: string
  ref: string | null
  input: Json
  status: 'queued' | 'claimed' | 'done' | 'failed' | 'fallback'
  result: Json
  error: string | null
  attempts: number
  claimed_at: string | null
  claimed_by: string | null
  done_at: string | null
  created_at: string
}

export type PmCommandStatus = 'queued' | 'planning' | 'running' | 'done' | 'failed' | 'cancelled'

export interface PmCommandRow {
  id: number
  source: string
  target: string
  text: string
  status: PmCommandStatus
  reply: string | null
  progress: unknown[]
  created_by: string | null
  created_by_owner: boolean
  created_by_permissions: string[] | null
  answered_via: 'local' | 'api' | null
  /** 附加資料：ask_owner（PM 問老闆的一句）、ask_answered_at、from_meeting（會議貼回）、alert_id… */
  meta: Record<string, unknown>
  created_at: string
  started_at: string | null
  done_at: string | null
}

export type NewPmCommandRow = Pick<PmCommandRow, 'text'> & Partial<Pick<PmCommandRow, 'source' | 'target' | 'created_by' | 'created_by_owner' | 'created_by_permissions' | 'status' | 'reply' | 'meta'>>

export type MemoryKindRow = 'lesson' | 'fact' | 'preference' | 'pitfall'

export interface MemoryRowDb {
  id: number
  agent_id: string
  kind: MemoryKindRow
  text: string
  tags: string[]
  weight: number
  uses: number
  source: string | null
  scope: 'generic' | 'project'
  created_at: string
  last_used_at: string | null
  archived_at: string | null
}

export type NewMemoryRow = Pick<MemoryRowDb, 'agent_id' | 'kind' | 'text' | 'tags'> & Partial<Pick<MemoryRowDb, 'weight' | 'source' | 'scope'>>

export interface CiRunRow {
  run_id: number
  attempt: number
  branch: string
  sha: string
  event: string
  commit_title: string | null
  run_url: string | null
  status: 'running' | 'passed' | 'failed' | 'cancelled'
  results: Record<string, string>
  failed_tests: string[]
  failed_count: number
  qa_task_id: string | null
  cto_task_id: string | null
  started_at: string
  finished_at: string | null
}

export type ActionStatus = 'done' | 'failed' | 'rejected' | 'reverted'

export interface ActionRow {
  id: number
  task_id: string
  agent_id: string
  action: string
  level: ActionLevel
  input: Json
  result: Json
  status: ActionStatus
  approval_id: string | null
  modified_by_owner: boolean
  revert: Json
  reverted_at: string | null
  reverted_by: string | null
  action_log_id: number | null
  summary: string | null
  created_at: string
}

export type NewActionRow = Omit<ActionRow, 'id' | 'created_at' | 'reverted_at' | 'reverted_by' | 'action_log_id'>

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired'

export interface ApprovalRow {
  id: string
  short_code: string
  task_id: string
  agent_id: string
  action: string
  summary: string
  input: Json
  status: ApprovalStatus
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
  edited_input: Json
  action_id: number | null
  /** 花錢的動作：送待確認時的預估金額（同意那一刻照這個數字從預算預留）；0008 才有 */
  estimated_cost: number | null
  expires_at: string
  created_at: string
}

export type NewApprovalRow = Pick<ApprovalRow, 'task_id' | 'agent_id' | 'action' | 'summary' | 'input' | 'expires_at'> & { estimated_cost?: number | null }

export interface ActionLogRow {
  /** 誰做的（員工 id、決定人帳號） */
  actor: string
  /** agent｜owner｜system */
  actor_role: string
  action: string
  target_type: string
  target_id: string | null
  detail: Json
  status: 'success' | 'fail'
}

export interface BudgetRow {
  agent_id: string
  /** 該月 1 號（專案時區），YYYY-MM-DD */
  month: string
  budget: number
  spent: number
  wishlist: unknown[]
}

export interface DesignAssetRow {
  id: number
  kind: string
  brief: Json
  mime: string | null
  /** SVG 字串或其他格式的 base64；有 url 就可以空 */
  data: string | null
  url: string | null
  width: number | null
  height: number | null
  status: 'draft' | 'approved' | 'revise'
  review: Json
  task_id: string | null
  created_by: string
  created_at: string
}
export type NewDesignAssetRow = Pick<DesignAssetRow, 'kind' | 'brief' | 'created_by'> & Partial<Pick<DesignAssetRow, 'mime' | 'data' | 'url' | 'width' | 'height' | 'status' | 'review' | 'task_id'>>

export interface DutyRunRow {
  id: number
  job: string
  ok: boolean
  result: Json
  error: string | null
  created_at: string
  logged_at: string | null
}

export type MeetingKind = 'decisions' | 'discussion' | 'standup' | 'ideation' | 'emergency'

export interface MeetingRow {
  id: string
  status: 'open' | 'closed'
  kind: MeetingKind
  /** 1／2 號會議室（open 的一定有） */
  room: number | null
  topic: string
  /** 出席的 AI 員工（主持人也在裡面） */
  attendees: string[]
  pm_command_id: number | null
  context: Json
  /** 現在誰在打字（辦公室演出用） */
  typing: string[]
  opened_by: string
  host: string
  agenda: unknown[]
  /** 議程的版本：每次改 agenda 加 1（樂觀鎖，updateMeeting 帶 ifAgendaVersion）；0009 才有 */
  agenda_version: number
  pos: number
  participants: Record<string, string>
  cursor: number
  last_human_at: string | null
  closed_reason: string | null
  outcome: string | null
  created_at: string
  closed_at: string | null
}

export type NewMeetingRow = Pick<MeetingRow, 'opened_by' | 'host' | 'agenda'> & Partial<Pick<MeetingRow, 'kind' | 'topic' | 'attendees' | 'pm_command_id' | 'context' | 'participants'>>

export interface MeetingQueueRow {
  id: number
  kind: 'standup' | 'ideation' | 'emergency'
  input: Json
  created_at: string
  started_at: string | null
  meeting_id: string | null
}

export type AlertLevelDb = 'urgent' | 'day' | 'digest'
export type AlertPhaseDb = 'alert' | 'update' | 'recovered' | 'info'

export interface OwnerAlertRow {
  id: number
  level: AlertLevelDb
  kind: string
  dedup_key: string
  phase: AlertPhaseDb
  title: string
  body: string
  refers_to: number | null
  fingerprint: string | null
  recipients: string[]
  occurred_at: string
  push_due_at: string
  pushed_at: string | null
  push_result: Json
  read_by: string[]
  meta: Record<string, unknown>
}
export type NewOwnerAlertRow = Pick<OwnerAlertRow, 'level' | 'kind' | 'dedup_key' | 'phase' | 'title' | 'body' | 'refers_to' | 'fingerprint' | 'recipients' | 'occurred_at' | 'push_due_at' | 'meta'> & Partial<Pick<OwnerAlertRow, 'pushed_at' | 'push_result'>>

export interface AlertQuery {
  dedupKey?: string
  kind?: string
  recipient?: string
  phase?: AlertPhaseDb
  /** 還沒送、push_due_at <= 這個時間 */
  dueBy?: string
  since?: string
  before?: string
  afterId?: number
  beforeId?: number
  pushed?: boolean
  id?: number
  /** 預設新的在前 */
  order?: 'asc' | 'desc'
  limit?: number
}

export interface PushSubRow {
  id: number
  username: string
  endpoint: string
  keys: Record<string, unknown>
  user_agent: string | null
  created_at: string
  last_used_at: string | null
  failed_at: string | null
  fail_reason: string | null
}

export interface AlertPrefsRow { username: string; urgent: boolean; day: boolean; digest: boolean }

export interface MeetingMessageRow {
  id: number
  meeting_id: string
  speaker: string
  kind: 'say' | 'system' | 'intro' | 'conclusion' | 'decision' | 'summary'
  text: string
  meta: Json
  created_at: string
}

export interface Store {
  // 開關
  getFlag(key: string): Promise<FlagRow | null>
  /** 沒有這列才插；回有沒有插 */
  insertFlagIfMissing(row: FlagRow): Promise<boolean>
  /** 有就改、沒有就插（匯入團隊設定、後台開關用） */
  upsertFlag(row: FlagRow): Promise<void>
  /** 全部開關（匯出、doctor 用） */
  listFlags(): Promise<FlagRow[]>

  // 職位說明書鏡像
  upsertRole(row: RoleRow): Promise<void>

  // 任務
  insertTask(row: NewTaskRow): Promise<TaskRow>
  getTask(id: string): Promise<TaskRow | null>
  /** ifStatus／ifAttempts 有給＝只在目前值等於它時才改（樂觀鎖）；回有沒有改到 */
  updateTask(id: string, patch: Partial<TaskRow>, opts?: TaskUpdateGuard): Promise<boolean>
  listTasks(q: TaskQuery): Promise<TaskRow[]>
  deleteTask(id: string): Promise<void>

  // 動作紀錄
  /** recordWork 的彙總列（input.aggregate＋window_start）同一窗重複插入要丟 duplicate key（同 0002 的唯一索引） */
  insertAction(row: NewActionRow): Promise<number>
  getAction(id: number): Promise<ActionRow | null>
  updateAction(id: number, patch: Partial<ActionRow>): Promise<void>
  /** 只在狀態還是 status 時改；回有沒有改到（撤回搶鎖用） */
  updateActionIfStatus(id: number, status: ActionRow['status'], patch: Partial<ActionRow>): Promise<boolean>
  /** recordWork：同一窗已經有的那列 */
  findWindowAction(agentId: string, action: string, window: string, windowStart: string): Promise<ActionRow | null>
  /** recordWork 併列：result.runs 還等於 prevRuns（null＝沒有 runs）才改；回有沒有改到 */
  updateActionIfRuns(id: number, patch: Partial<ActionRow>, prevRuns: number | null): Promise<boolean>
  listActions(q: { agentId?: string; taskId?: string; action?: string; since?: string; limit?: number }): Promise<ActionRow[]>

  // 稽核軌跡
  insertActionLog(row: ActionLogRow): Promise<number | null>
  updateActionLogDetail(id: number, detail: Json): Promise<void>

  // 員工可調的設定（agent_settings；PM 的規劃也放這裡）
  getSetting(agentId: string, key: string): Promise<SettingRow | null>
  setSetting(agentId: string, key: string, value: Json, by?: string | null, taskId?: string | null): Promise<void>
  /** key 以 prefix 開頭的全部 */
  listSettings(agentId: string, prefix: string): Promise<SettingRow[]>

  // AI 呼叫紀錄（訂閱為主：次數；API：金額）
  insertAiCall(row: AiCallRow): Promise<void>
  /** since 之後的次數與金額；purposePrefix 有給只算那一類；呼叫失敗（error 有值）的不算 */
  countAiCalls(q: { since: string; purposePrefix?: string; via?: AiCallRow['via'] }): Promise<{ calls: number; usd: number }>
  /** 期間內的每一筆（舊到新；用量報表用）。until 不含 */
  listAiCalls(q: { since: string; until?: string; limit?: number }): Promise<(AiCallRow & { created_at: string })[]>
  getAiCap(month: string): Promise<AiCapRow | null>
  upsertAiCap(row: AiCapRow): Promise<void>

  // 本機開發佇列（agent_tasks blocked_on 'dev'、payload.dev；0003 的 aiteam.agent_dev_* 函數）
  /** 先把卡在 building 超過 stuckHours 的算失敗一次（滿 maxFails 標 failed），再拿最早排隊的那張 */
  devClaim(worker: string, nowIso: string, opts?: { stuckHours?: number; maxFails?: number }): Promise<DevJob | null>
  devHeartbeat(taskId: string, nowIso: string): Promise<boolean>
  devDone(taskId: string, p: { commit: string; summary: string; files: string[] }, nowIso: string): Promise<boolean>
  /** 回新的狀態（queued 再排一次｜failed 放棄）；那張不在 building 回 null */
  devFail(taskId: string, reason: string, nowIso: string, opts?: { maxFails?: number }): Promise<'queued' | 'failed' | null>

  // 本機待辦表（ai_local_jobs）
  insertLocalJob(row: { kind: string; ref?: string | null; input?: Json }): Promise<LocalJobRow>
  /** 卡在 claimed 超過 30 分鐘的放回 queued，再拿 limit 張 */
  claimLocalJobs(kinds: string[] | null, worker: string, limit: number, nowIso: string): Promise<LocalJobRow[]>
  /** 只在 claimed／queued 時收尾；回有沒有改到 */
  finishLocalJob(id: number, p: { result?: Json; error?: string | null }, nowIso: string): Promise<'done' | 'failed' | null>
  countLocalJobs(): Promise<Record<string, Record<string, number>>>

  // 指令信箱（pm_commands）
  insertPmCommand(row: NewPmCommandRow): Promise<PmCommandRow>
  getPmCommand(id: number): Promise<PmCommandRow | null>
  /** queued → planning（條件更新，兩個工人不會拿到同一則） */
  claimPmCommands(limit: number, nowIso: string, target?: string): Promise<PmCommandRow[]>
  updatePmCommand(id: number, patch: Partial<PmCommandRow>): Promise<PmCommandRow | null>
  /** 同一個人做完的舊對話，新的在前；beforeId 有給只拿比它舊的 */
  pmHistory(createdBy: string, opts: { beforeId?: number; q?: string; limit: number; target?: string }): Promise<PmCommandRow[]>
  countPmCommands(status: PmCommandStatus): Promise<number>

  // 員工記憶（agent_memory）
  insertMemory(row: NewMemoryRow): Promise<number>
  /** 沒封存的，新的在前 */
  listMemories(agentId: string, opts?: { limit?: number }): Promise<MemoryRowDb[]>
  updateMemory(id: number, patch: Partial<MemoryRowDb>): Promise<void>

  // 自動測試（ci_runs）
  getCiRun(runId: number): Promise<CiRunRow | null>
  upsertCiRun(row: Partial<CiRunRow> & Pick<CiRunRow, 'run_id' | 'branch' | 'sha' | 'event'>): Promise<void>
  updateCiRun(runId: number, patch: Partial<CiRunRow>): Promise<void>
  /** event 的最新一場（since 之後） */
  latestCiRun(event: string, since: string): Promise<CiRunRow | null>

  // 設計素材（design_assets）
  insertDesignAsset(row: NewDesignAssetRow): Promise<number>
  getDesignAsset(id: number): Promise<DesignAssetRow | null>
  updateDesignAsset(id: number, patch: Partial<DesignAssetRow>): Promise<void>
  listDesignAssets(q?: { status?: DesignAssetRow['status']; limit?: number }): Promise<DesignAssetRow[]>

  // 排程執行紀錄（duty_job_runs：launchd／本機排程、資料庫排程做完寫一列）
  insertDutyRun(row: { job: string; ok: boolean; result?: Json; error?: string | null; at?: string }): Promise<number>
  /** 還沒記到員工名下的 */
  listUnloggedDutyRuns(limit: number): Promise<DutyRunRow[]>
  markDutyRunsLogged(ids: number[], nowIso: string): Promise<void>
  /** 每支排程最後一次跑的時間與結果、since 之後失敗幾次 */
  dutyRunSummary(since: string): Promise<Record<string, { last_at: string; ok: boolean; error: string | null; fails: number }>>

  // 會議（owner_meetings、owner_meeting_messages、owner_meeting_queue）
  /**
   * 開一場：自動挑空的會議室（1／2）。待確認會議（kind decisions，預設）全站最多一場：已經有就回那場（created=false）；
   * 兩間都在用回 { meeting: null, created: false, busy: true }。
   */
  openMeeting(row: NewMeetingRow): Promise<{ meeting: MeetingRow | null; created: boolean; busy?: boolean }>
  getMeeting(id: string): Promise<MeetingRow | null>
  /** 開著的待確認會議（kind decisions） */
  getOpenMeeting(): Promise<MeetingRow | null>
  /** 所有開著的會議（照會議室） */
  listOpenMeetings(): Promise<MeetingRow[]>
  /** 新的在前 */
  listMeetings(q: { kind?: MeetingKind; openedBy?: string; status?: MeetingRow['status']; limit?: number }): Promise<MeetingRow[]>
  /** ifStatus／ifOutcomeNull：條件更新（搶） */
  /** patch 有 agenda 就把 agenda_version 加 1；ifAgendaVersion＝只有版本還是這個才寫（議程樂觀鎖，被別人先改了回 false） */
  updateMeeting(id: string, patch: Partial<MeetingRow>, opts?: { ifStatus?: MeetingRow['status']; ifOutcomeNull?: boolean; ifAgendaVersion?: number }): Promise<boolean>
  enqueueMeeting(row: { kind: MeetingQueueRow['kind']; input: Json }): Promise<MeetingQueueRow>
  /** 還沒開的，舊的在前 */
  listMeetingQueue(): Promise<MeetingQueueRow[]>
  /** started_at 還是空的才改（搶）；回有沒有搶到 */
  startQueuedMeeting(id: number, nowIso: string): Promise<boolean>
  setQueuedMeetingId(id: number, meetingId: string | null): Promise<void>

  // 老闆通報（owner_alerts、owner_push_subs、owner_alert_prefs）
  insertAlert(row: NewOwnerAlertRow): Promise<OwnerAlertRow>
  updateAlert(id: number, patch: Partial<Pick<OwnerAlertRow, 'pushed_at' | 'push_result' | 'read_by' | 'meta'>>): Promise<void>
  listAlerts(q: AlertQuery): Promise<OwnerAlertRow[]>
  getAlertPrefs(username: string): Promise<AlertPrefsRow | null>
  saveAlertPrefs(row: AlertPrefsRow): Promise<void>
  /** endpoint 一樣就更新（重新訂閱＝清掉失效標記） */
  upsertPushSub(row: Pick<PushSubRow, 'username' | 'endpoint' | 'keys'> & { user_agent?: string | null }): Promise<void>
  listPushSubs(usernames: string[]): Promise<PushSubRow[]>
  updatePushSub(id: number, patch: Partial<Pick<PushSubRow, 'last_used_at' | 'failed_at' | 'fail_reason'>>): Promise<void>
  deletePushSub(username: string, endpoint: string): Promise<void>
  /** 每個 sha 最新一場的狀態（event 有給只看那一種） */
  ciStatusBySha(shas: string[], event?: string): Promise<Record<string, CiRunRow['status']>>
  insertMeetingMessage(row: Pick<MeetingMessageRow, 'meeting_id' | 'speaker' | 'kind' | 'text'> & { meta?: Json }): Promise<MeetingMessageRow>
  listMeetingMessages(meetingId: string, afterId?: number): Promise<MeetingMessageRow[]>
  updateMeetingMessage(id: number, patch: Partial<Pick<MeetingMessageRow, 'meta' | 'text'>>): Promise<void>

  // 每日上限：原子 +1；cap null＝不限（照樣計數）；已滿或 cap<=0 回 null
  dailyCountTry(agentId: string, action: string, cap: number | null, day: string): Promise<number | null>

  // 預算
  getBudget(agentId: string, month: string): Promise<BudgetRow | null>
  addBudgetWish(agentId: string, month: string, budget: number, item: Record<string, unknown>): Promise<void>
  addBudgetSpent(agentId: string, month: string, budget: number, amount: number): Promise<void>
  /** 原子預留：預算 > 0 且 spent + amount <= budget 才加進 spent、回 true；不夠回 false（不加）。同時多筆也不會超支 */
  reserveBudget(agentId: string, month: string, budget: number, amount: number): Promise<boolean>

  // 等級覆寫
  getLevelOverride(agentId: string, action: string): Promise<ActionLevel | null>
  setLevelOverride(agentId: string, action: string, level: ActionLevel, by: string, reason?: string | null): Promise<void>
  listLevelOverrides(): Promise<{ agent_id: string; action: string; level: ActionLevel }[]>

  // 待確認
  insertApproval(row: NewApprovalRow): Promise<ApprovalRow>
  getApproval(id: string): Promise<ApprovalRow | null>
  /** 不限狀態、新的在前 */
  findApprovalsByCode(shortCode: string): Promise<ApprovalRow[]>
  /** 只在還是 pending 時改；回有沒有改到（搶鎖） */
  updateApprovalIfPending(id: string, patch: Partial<ApprovalRow>): Promise<boolean>
  updateApproval(id: string, patch: Partial<ApprovalRow>): Promise<void>
  countPendingApprovals(taskId: string, exceptId?: string): Promise<number>
  /** 這張任務的所有待確認，新的在前 */
  listApprovalsByTask(taskId: string): Promise<ApprovalRow[]>
  /** pending 且 expires_at < now 的全部標 expired，回被標的那幾列 */
  expirePendingApprovals(nowIso: string): Promise<ApprovalRow[]>
  /** pending 且還沒過期，新的在前 */
  listPendingApprovals(nowIso: string): Promise<ApprovalRow[]>
  /** 同意了卻沒有執行紀錄的：status approved、action_id 空、decided_at 早於 decidedBefore（舊的在前） */
  listApprovedWithoutAction(decidedBefore: string, limit?: number): Promise<ApprovalRow[]>
}
