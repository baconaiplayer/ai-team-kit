/**
 * 記憶體版 Store：測試與本機試跑用，行為照 migrations/aiteam/*.sql 的函數、條件更新與唯一索引。
 * 跟 Postgres 版（./pg.ts）跑同一套測試（tests/helpers/harness.ts），兩邊行為不一樣就是 bug。
 * 另外多幾個測試用的小工具（setFlag、setLevelOverride、setBudget）。
 */
import { randomUUID } from 'node:crypto'
import type { ActionLevel } from '../agentCore/types'
import type {
  ActionLogRow,
  ActionRow,
  AiCallRow,
  AiCapRow,
  ApprovalRow,
  BudgetRow,
  CiRunRow,
  DesignAssetRow,
  DutyRunRow,
  AlertPrefsRow,
  AlertQuery,
  MeetingKind,
  MeetingMessageRow,
  MeetingQueueRow,
  MeetingRow,
  NewMeetingRow,
  NewOwnerAlertRow,
  OwnerAlertRow,
  PushSubRow,
  NewDesignAssetRow,
  DevJob,
  DevState,
  FlagRow,
  Json,
  LocalJobRow,
  MemoryRowDb,
  NewActionRow,
  NewApprovalRow,
  NewMemoryRow,
  NewPmCommandRow,
  NewTaskRow,
  PmCommandRow,
  PmCommandStatus,
  RoleRow,
  SettingRow,
  Store,
  TaskQuery,
  TaskRow,
  TaskUpdateGuard,
} from './types'

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))
const K = (...parts: (string | number)[]) => parts.join('\u0000')

function shortCode(): string {
  return randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()
}

/** payload 第一層 @> 比對（跟 jsonb @> 在字串、數字、布林上一樣） */
function contains(payload: Json, want: Record<string, string | number | boolean>): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const p = payload as Record<string, unknown>
  return Object.entries(want).every(([k, v]) => p[k] === v)
}

export function devStateOf(payload: Json): DevState | null {
  const d = payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>).dev : null
  return d && typeof d === 'object' && !Array.isArray(d) ? (d as DevState) : null
}

const hours = (h: number) => h * 3600_000

export class MemoryStore implements Store {
  flags = new Map<string, FlagRow>()
  roles = new Map<string, RoleRow>()
  tasks = new Map<string, TaskRow>()
  actions = new Map<number, ActionRow>()
  logs: (ActionLogRow & { id: number; created_at: string })[] = []
  approvals = new Map<string, ApprovalRow>()
  dailyCounts = new Map<string, number>()
  budgets = new Map<string, BudgetRow>()
  overrides = new Map<string, ActionLevel>()
  settings = new Map<string, SettingRow>()
  aiCalls: (AiCallRow & { created_at: string })[] = []
  aiCaps = new Map<string, AiCapRow>()
  localJobs = new Map<number, LocalJobRow & { fallback_at: string | null }>()
  pmCommands = new Map<number, PmCommandRow>()
  memories = new Map<number, MemoryRowDb>()
  ciRuns = new Map<number, CiRunRow>()
  designAssets = new Map<number, DesignAssetRow>()
  dutyRuns: DutyRunRow[] = []
  meetings = new Map<string, MeetingRow>()
  meetingMessages: MeetingMessageRow[] = []
  meetingQueue = new Map<number, MeetingQueueRow>()
  alerts = new Map<number, OwnerAlertRow>()
  alertPrefs = new Map<string, AlertPrefsRow>()
  pushSubs = new Map<number, PushSubRow>()
  private seq = { action: 0, log: 0, job: 0, cmd: 0, mem: 0, asset: 0, duty: 0, msg: 0, queue: 0, alert: 0, sub: 0 }
  /** 測試用：換時鐘（created_at 等預設值用它） */
  clock: () => Date = () => new Date()
  private nowIso = () => this.clock().toISOString()

  // ── 測試用 ──
  setFlag(key: string, enabled: boolean, state: string | null = enabled ? 'on' : 'off') {
    this.flags.set(key, { key, enabled, state })
  }
  async setLevelOverride(agentId: string, action: string, level: ActionLevel, _by = 'test', _reason: string | null = null) {
    this.overrides.set(K(agentId, action), level)
  }
  async listLevelOverrides() {
    return [...this.overrides.entries()].map(([k, level]) => { const [agent_id, action] = k.split('\u0000'); return { agent_id, action, level } })
  }
  async upsertFlag(row: FlagRow) {
    this.flags.set(row.key, clone(row))
  }
  async listFlags() {
    return clone([...this.flags.values()].sort((a, b) => a.key.localeCompare(b.key)))
  }
  setBudget(agentId: string, month: string, budget: number, spent = 0) {
    this.budgets.set(K(agentId, month), { agent_id: agentId, month, budget, spent, wishlist: [] })
  }

  // ── 開關 ──
  async getFlag(key: string) {
    return clone(this.flags.get(key) ?? null)
  }
  async insertFlagIfMissing(row: FlagRow) {
    if (this.flags.has(row.key)) return false
    this.flags.set(row.key, clone(row))
    return true
  }

  async upsertRole(row: RoleRow) {
    this.roles.set(row.id, clone(row))
  }

  // ── 任務 ──
  async insertTask(row: NewTaskRow) {
    const t: TaskRow = {
      ...clone(row),
      blocked_on: row.blocked_on ?? null,
      id: randomUUID(),
      created_at: this.nowIso(),
      finished_at: null,
      result: null,
      inbox_at: null,
      escalations: [],
      attempts: 0,
      last_error: null,
    }
    this.tasks.set(t.id, t)
    return clone(t)
  }
  async getTask(id: string) {
    return clone(this.tasks.get(id) ?? null)
  }
  async updateTask(id: string, patch: Partial<TaskRow>, opts?: TaskUpdateGuard) {
    const t = this.tasks.get(id)
    if (!t) return false
    if (opts?.ifStatus && t.status !== opts.ifStatus) return false
    if (opts?.ifAttempts != null && t.attempts !== opts.ifAttempts) return false
    Object.assign(t, clone(patch))
    return true
  }
  async listTasks(q: TaskQuery) {
    let rows = [...this.tasks.values()].filter((t) => {
      if (q.ids && !q.ids.includes(t.id)) return false
      if (q.status && !q.status.includes(t.status)) return false
      if (q.assignee && t.assignee !== q.assignee) return false
      if (q.type && t.type !== q.type) return false
      if (q.types && !q.types.includes(t.type)) return false
      if (q.notTypes && q.notTypes.includes(t.type)) return false
      if (q.blockedOn !== undefined && t.blocked_on !== q.blockedOn) return false
      if (q.parentTaskId && t.parent_task_id !== q.parentTaskId) return false
      if (q.inboxed === true && !t.inbox_at) return false
      if (q.inboxed === false && t.inbox_at) return false
      if (q.dueBefore && !(t.due_at && t.due_at < q.dueBefore)) return false
      if (q.createdBefore && !(t.created_at < q.createdBefore)) return false
      if (q.createdAfter && !(t.created_at >= q.createdAfter)) return false
      if (q.refType && t.ref_type !== q.refType) return false
      if (q.refId && t.ref_id !== q.refId) return false
      if (q.payloadContains && !contains(t.payload, q.payloadContains)) return false
      if (q.payloadHas && !(t.payload && typeof t.payload === 'object' && !Array.isArray(t.payload) && q.payloadHas in t.payload)) return false
      return true
    })
    if (q.order === 'inbox') {
      rows.sort((a, b) => (a.priority === b.priority ? 0 : a.priority === 'urgent' ? -1 : 1) || String(a.due_at ?? '9999').localeCompare(String(b.due_at ?? '9999')) || a.created_at.localeCompare(b.created_at))
    } else if (q.order === 'created_desc') {
      rows.sort((a, b) => b.created_at.localeCompare(a.created_at))
    } else {
      rows.sort((a, b) => a.created_at.localeCompare(b.created_at))
    }
    if (q.limit != null) rows = rows.slice(0, q.limit)
    return clone(rows)
  }
  async deleteTask(id: string) {
    this.tasks.delete(id)
  }

  // ── 動作紀錄 ──
  async insertAction(row: NewActionRow) {
    const inp = row.input && typeof row.input === 'object' && !Array.isArray(row.input) ? (row.input as Record<string, unknown>) : null
    if (inp && 'window_start' in inp) {
      for (const a of this.actions.values()) {
        const ai = a.input as Record<string, unknown> | null
        if (a.agent_id === row.agent_id && a.action === row.action && ai && ai.aggregate === inp.aggregate && ai.window_start === inp.window_start) {
          throw new Error('duplicate key value violates unique constraint "uq_aiteam_actions_record_window"')
        }
      }
    }
    const id = ++this.seq.action
    this.actions.set(id, { ...clone(row), id, created_at: this.nowIso(), reverted_at: null, reverted_by: null, action_log_id: null })
    return id
  }
  async getAction(id: number) {
    return clone(this.actions.get(id) ?? null)
  }
  async updateAction(id: number, patch: Partial<ActionRow>) {
    const a = this.actions.get(id)
    if (a) Object.assign(a, clone(patch))
  }
  async updateActionIfStatus(id: number, status: ActionRow['status'], patch: Partial<ActionRow>) {
    const a = this.actions.get(id)
    if (!a || a.status !== status) return false
    Object.assign(a, clone(patch))
    return true
  }
  async findWindowAction(agentId: string, action: string, window: string, windowStart: string) {
    for (const a of this.actions.values()) {
      const ai = a.input as Record<string, unknown> | null
      if (a.agent_id === agentId && a.action === action && ai?.aggregate === window && ai?.window_start === windowStart) return clone(a)
    }
    return null
  }
  async updateActionIfRuns(id: number, patch: Partial<ActionRow>, prevRuns: number | null) {
    const a = this.actions.get(id)
    if (!a) return false
    const runs = (a.result as { runs?: unknown } | null)?.runs
    if (prevRuns == null ? runs != null : Number(runs) !== prevRuns) return false
    Object.assign(a, clone(patch))
    return true
  }
  async listActions(q: { agentId?: string; taskId?: string; action?: string; since?: string; limit?: number }) {
    let rows = [...this.actions.values()].filter(
      (a) => (!q.agentId || a.agent_id === q.agentId) && (!q.taskId || a.task_id === q.taskId) && (!q.action || a.action === q.action) && (!q.since || a.created_at >= q.since),
    )
    rows.sort((a, b) => a.id - b.id)
    if (q.limit != null) rows = rows.slice(0, q.limit)
    return clone(rows)
  }

  async insertActionLog(row: ActionLogRow) {
    const id = ++this.seq.log
    this.logs.push({ ...clone(row), id, created_at: this.nowIso() })
    return id
  }
  async updateActionLogDetail(id: number, detail: Json) {
    const l = this.logs.find((x) => x.id === id)
    if (l) l.detail = clone(detail)
  }

  // ── 每日上限、預算、等級 ──
  async dailyCountTry(agentId: string, action: string, cap: number | null, day: string) {
    if (cap != null && cap <= 0) return null
    const k = K(agentId, day, action)
    const n = this.dailyCounts.get(k) ?? 0
    if (cap != null && n >= cap) return null
    this.dailyCounts.set(k, n + 1)
    return n + 1
  }

  async getBudget(agentId: string, month: string) {
    return clone(this.budgets.get(K(agentId, month)) ?? null)
  }
  private budgetRow(agentId: string, month: string, budget: number): BudgetRow {
    const k = K(agentId, month)
    let b = this.budgets.get(k)
    if (!b) {
      b = { agent_id: agentId, month, budget, spent: 0, wishlist: [] }
      this.budgets.set(k, b)
    }
    return b
  }
  async addBudgetWish(agentId: string, month: string, budget: number, item: Record<string, unknown>) {
    this.budgetRow(agentId, month, budget).wishlist.push(clone(item))
  }
  async addBudgetSpent(agentId: string, month: string, budget: number, amount: number) {
    this.budgetRow(agentId, month, budget).spent += amount
  }
  async reserveBudget(agentId: string, month: string, budget: number, amount: number) {
    const b = this.budgetRow(agentId, month, budget)
    if (!(Number(b.budget) > 0) || Number(b.spent) + amount > Number(b.budget)) return false
    b.spent = Number(b.spent) + amount
    return true
  }

  async getLevelOverride(agentId: string, action: string) {
    return this.overrides.get(K(agentId, action)) ?? null
  }

  // ── 待確認 ──
  async insertApproval(row: NewApprovalRow) {
    const pendingCodes = new Set([...this.approvals.values()].filter((a) => a.status === 'pending').map((a) => a.short_code))
    let code = shortCode()
    while (pendingCodes.has(code)) code = shortCode()
    const a: ApprovalRow = {
      ...clone(row),
      id: randomUUID(),
      short_code: code,
      status: 'pending',
      decided_by: null,
      decided_at: null,
      decision_note: null,
      edited_input: null,
      action_id: null,
      estimated_cost: row.estimated_cost ?? null,
      created_at: this.nowIso(),
    }
    this.approvals.set(a.id, a)
    return clone(a)
  }
  async getApproval(id: string) {
    return clone(this.approvals.get(id) ?? null)
  }
  async findApprovalsByCode(code: string) {
    return clone([...this.approvals.values()].filter((a) => a.short_code === code).reverse())
  }
  async updateApprovalIfPending(id: string, patch: Partial<ApprovalRow>) {
    const a = this.approvals.get(id)
    if (!a || a.status !== 'pending') return false
    Object.assign(a, clone(patch))
    return true
  }
  async updateApproval(id: string, patch: Partial<ApprovalRow>) {
    const a = this.approvals.get(id)
    if (a) Object.assign(a, clone(patch))
  }
  async countPendingApprovals(taskId: string, exceptId?: string) {
    return [...this.approvals.values()].filter((a) => a.task_id === taskId && a.status === 'pending' && a.id !== exceptId).length
  }
  async listApprovalsByTask(taskId: string) {
    return clone([...this.approvals.values()].filter((a) => a.task_id === taskId).reverse())
  }
  async expirePendingApprovals(nowIso: string) {
    const out: ApprovalRow[] = []
    for (const a of this.approvals.values()) {
      if (a.status === 'pending' && a.expires_at < nowIso) {
        a.status = 'expired'
        out.push(clone(a))
      }
    }
    return out
  }
  async listPendingApprovals(nowIso: string) {
    return clone([...this.approvals.values()].filter((a) => a.status === 'pending' && a.expires_at > nowIso).reverse())
  }
  async listApprovedWithoutAction(decidedBefore: string, limit = 50) {
    return clone([...this.approvals.values()].filter((a) => a.status === 'approved' && a.action_id == null && !!a.decided_at && a.decided_at < decidedBefore).sort((a, b) => String(a.decided_at).localeCompare(String(b.decided_at))).slice(0, limit))
  }

  // ── 設定 ──
  async getSetting(agentId: string, key: string) {
    return clone(this.settings.get(K(agentId, key)) ?? null)
  }
  async setSetting(agentId: string, key: string, value: Json, by: string | null = null, taskId: string | null = null) {
    this.settings.set(K(agentId, key), { agent_id: agentId, key, value: clone(value), updated_by: by, task_id: taskId, updated_at: this.nowIso() })
  }
  async listSettings(agentId: string, prefix: string) {
    return clone([...this.settings.values()].filter((s) => s.agent_id === agentId && s.key.startsWith(prefix)).sort((a, b) => a.key.localeCompare(b.key)))
  }

  // ── AI 呼叫 ──
  async insertAiCall(row: AiCallRow) {
    const int = (n: unknown) => (n == null || !Number.isFinite(Number(n)) ? null : Math.max(0, Math.round(Number(n))))
    this.aiCalls.push({
      ...clone(row), difficulty: row.difficulty ?? null, input_tokens: int(row.input_tokens), output_tokens: int(row.output_tokens),
      ok: row.ok ?? null, task_type: row.task_type ?? null, error: row.error ?? null, created_at: this.nowIso(),
    })
  }
  async countAiCalls(q: { since: string; purposePrefix?: string; via?: AiCallRow['via'] }) {
    const rows = this.aiCalls.filter((c) => c.created_at >= q.since && !c.error && (!q.purposePrefix || c.purpose.startsWith(q.purposePrefix)) && (!q.via || c.via === q.via))
    return { calls: rows.length, usd: Math.round(rows.reduce((s, r) => s + (Number(r.cost_usd) || 0), 0) * 10000) / 10000 }
  }
  async listAiCalls(q: { since: string; until?: string; limit?: number }) {
    return clone(this.aiCalls.filter((c) => c.created_at >= q.since && (!q.until || c.created_at < q.until)).slice(0, q.limit ?? 50_000))
  }
  async getAiCap(month: string) {
    return clone(this.aiCaps.get(month) ?? null)
  }
  async upsertAiCap(row: AiCapRow) {
    this.aiCaps.set(row.month, clone(row))
  }

  // ── 本機開發佇列（照 0003 aiteam.agent_dev_*）──
  private devRecord(taskId: string, summary: string, failed = false) {
    if (!this.roles.has('cto')) return
    const id = ++this.seq.action
    const logId = ++this.seq.log
    const now = this.nowIso()
    this.logs.push({
      actor: 'cto', actor_role: 'agent', action: 'dev_change', target_type: 'agent_action', target_id: String(id),
      detail: { level: 'L3', summary: summary.slice(0, 400), task_id: taskId, recorded: true, agent_action_id: id, local_dev: true },
      status: failed ? 'fail' : 'success', id: logId, created_at: now,
    })
    this.actions.set(id, {
      id, task_id: taskId, agent_id: 'cto', action: 'dev_change', level: 'L3', input: { recorded: true, local_dev: true }, result: {},
      status: failed ? 'failed' : 'done', approval_id: null, modified_by_owner: false, revert: null, reverted_at: null, reverted_by: null,
      action_log_id: logId, summary: summary.slice(0, 400), created_at: now,
    })
  }
  private devTasks() {
    return [...this.tasks.values()].filter((t) => t.status === 'doing' && t.blocked_on === 'dev' && devStateOf(t.payload))
  }
  private setDev(t: TaskRow, patch: Partial<DevState>) {
    const p = (t.payload ?? {}) as Record<string, unknown>
    t.payload = { ...p, dev: { ...(devStateOf(t.payload) ?? {}), ...patch } } as Json
  }
  async devClaim(worker: string, nowIso: string, opts: { stuckHours?: number; maxFails?: number } = {}) {
    const stuck = opts.stuckHours ?? 3
    const maxFails = opts.maxFails ?? 2
    const nowMs = Date.parse(nowIso)
    for (const t of this.devTasks()) {
      const d = devStateOf(t.payload)!
      if (d.state !== 'building') continue
      const last = Date.parse(d.heartbeat_at ?? d.claimed_at ?? nowIso)
      if (last >= nowMs - hours(stuck)) continue
      const fails = Number(d.fails ?? 0) + 1
      this.setDev(t, { state: fails >= maxFails ? 'failed' : 'queued', fails, error: `本機寫了超過 ${stuck} 小時沒回報，當作失敗一次`, failed_at: nowIso })
      this.devRecord(t.id, `「${devLabel(t)}」超過 ${stuck} 小時沒回報，算失敗一次（第 ${fails} 次）`, true)
    }
    const queued = this.devTasks()
      .filter((t) => devStateOf(t.payload)!.state === 'queued')
      .sort((a, b) => String(devStateOf(a.payload)!.queued_at ?? '9999').localeCompare(String(devStateOf(b.payload)!.queued_at ?? '9999')) || a.created_at.localeCompare(b.created_at))
    const t = queued[0]
    if (!t) return null
    const d = devStateOf(t.payload)!
    this.setDev(t, { state: 'building', claimed_at: nowIso, heartbeat_at: nowIso, worker: worker.slice(0, 80), attempts: Number(d.attempts ?? 0) + 1 })
    this.devRecord(t.id, `開工：「${devLabel(t)}」`)
    return clone(devJobOf(t, t.parent_task_id ? this.tasks.get(t.parent_task_id) ?? null : null))
  }
  async devHeartbeat(taskId: string, nowIso: string) {
    const t = this.tasks.get(taskId)
    if (!t || devStateOf(t.payload)?.state !== 'building') return false
    this.setDev(t, { heartbeat_at: nowIso })
    return true
  }
  async devDone(taskId: string, p: { commit: string; summary: string; files: string[] }, nowIso: string) {
    const t = this.tasks.get(taskId)
    if (!t || devStateOf(t.payload)?.state !== 'building') return false
    this.setDev(t, { state: 'committed', commit: p.commit.slice(0, 64), summary: p.summary.slice(0, 1500), files: p.files, committed_at: nowIso, error: null })
    this.devRecord(t.id, `寫好了等推版：「${devLabel(t)}」（commit ${p.commit.slice(0, 9)}）`)
    return true
  }
  async devFail(taskId: string, reason: string, nowIso: string, opts: { maxFails?: number } = {}) {
    const t = this.tasks.get(taskId)
    const d = t ? devStateOf(t.payload) : null
    if (!t || d?.state !== 'building') return null
    const fails = Number(d.fails ?? 0) + 1
    const state = fails >= (opts.maxFails ?? 2) ? 'failed' : 'queued'
    this.setDev(t, { state, fails, error: (reason || '（沒寫原因）').slice(0, 1000), failed_at: nowIso })
    this.devRecord(t.id, `「${devLabel(t)}」沒做成（第 ${fails} 次）：${reason.slice(0, 200)}`, true)
    return state
  }

  // ── 本機待辦表 ──
  async insertLocalJob(row: { kind: string; ref?: string | null; input?: Json }) {
    if (row.ref != null && [...this.localJobs.values()].some((j) => j.kind === row.kind && j.ref === row.ref)) {
      throw new Error('duplicate key value violates unique constraint "uq_aiteam_local_jobs_kind_ref"')
    }
    const id = ++this.seq.job
    const j = { id, kind: row.kind, ref: row.ref ?? null, input: clone(row.input ?? {}), status: 'queued' as const, result: null, error: null, attempts: 0, claimed_at: null, claimed_by: null, done_at: null, created_at: this.nowIso(), fallback_at: null }
    this.localJobs.set(id, j)
    return clone(j)
  }
  async claimLocalJobs(kinds: string[] | null, worker: string, limit: number, nowIso: string) {
    const stale = Date.parse(nowIso) - 30 * 60_000
    for (const j of this.localJobs.values()) {
      if (j.status === 'claimed' && j.claimed_at && Date.parse(j.claimed_at) < stale) Object.assign(j, { status: 'queued', claimed_at: null, claimed_by: null })
    }
    const n = Math.max(1, Math.min(limit || 1, 50))
    const picked = [...this.localJobs.values()]
      .filter((j) => j.status === 'queued' && (!kinds?.length || kinds.includes(j.kind)) && (!j.fallback_at || j.fallback_at > nowIso))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)
      .slice(0, n)
    for (const j of picked) Object.assign(j, { status: 'claimed', claimed_at: nowIso, claimed_by: (worker || 'worker').slice(0, 80), attempts: j.attempts + 1 })
    return clone(picked.map(({ fallback_at: _f, ...r }) => r))
  }
  async finishLocalJob(id: number, p: { result?: Json; error?: string | null }, nowIso: string) {
    const j = this.localJobs.get(id)
    if (!j || !['claimed', 'queued'].includes(j.status)) return null
    if (p.error) Object.assign(j, { status: 'failed', error: p.error.slice(0, 1000), done_at: nowIso })
    else Object.assign(j, { status: 'done', result: clone(p.result ?? {}), error: null, done_at: nowIso })
    return j.status as 'done' | 'failed'
  }
  async countLocalJobs() {
    const out: Record<string, Record<string, number>> = {}
    for (const j of this.localJobs.values()) {
      if (j.status !== 'queued' && j.status !== 'claimed') continue
      out[j.kind] ??= {}
      out[j.kind][j.status] = (out[j.kind][j.status] ?? 0) + 1
    }
    return out
  }

  // ── 指令信箱 ──
  async insertPmCommand(row: NewPmCommandRow) {
    const id = ++this.seq.cmd
    const c: PmCommandRow = {
      id, source: row.source ?? 'chat', target: row.target ?? 'pm', text: row.text, status: row.status ?? 'queued', reply: row.reply ?? null, progress: [],
      created_by: row.created_by ?? null, created_by_owner: !!row.created_by_owner, created_by_permissions: row.created_by_permissions ?? null,
      answered_via: null, meta: clone(row.meta ?? {}), created_at: this.nowIso(), started_at: null, done_at: row.status === 'done' ? this.nowIso() : null,
    }
    this.pmCommands.set(id, c)
    return clone(c)
  }
  async getPmCommand(id: number) {
    return clone(this.pmCommands.get(id) ?? null)
  }
  async claimPmCommands(limit: number, nowIso: string, target = 'pm') {
    const out: PmCommandRow[] = []
    const rows = [...this.pmCommands.values()].filter((c) => c.status === 'queued' && c.target === target).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)
    for (const c of rows.slice(0, Math.max(1, Math.min(limit || 1, 10)))) {
      Object.assign(c, { status: 'planning', started_at: nowIso, answered_via: 'local' })
      out.push(clone(c))
    }
    return out
  }
  async updatePmCommand(id: number, patch: Partial<PmCommandRow>) {
    const c = this.pmCommands.get(id)
    if (!c) return null
    Object.assign(c, clone(patch))
    return clone(c)
  }
  async pmHistory(createdBy: string, opts: { beforeId?: number; q?: string; limit: number; target?: string }) {
    const kw = (opts.q ?? '').trim().toLowerCase()
    return clone(
      [...this.pmCommands.values()]
        .filter((c) => c.created_by === createdBy && c.status === 'done' && c.target === (opts.target ?? 'pm') && (!opts.beforeId || c.id < opts.beforeId))
        .filter((c) => !kw || c.text.toLowerCase().includes(kw) || (c.reply ?? '').toLowerCase().includes(kw))
        .sort((a, b) => b.id - a.id)
        .slice(0, opts.limit),
    )
  }
  async countPmCommands(status: PmCommandStatus) {
    return [...this.pmCommands.values()].filter((c) => c.status === status).length
  }

  // ── 員工記憶 ──
  async insertMemory(row: NewMemoryRow) {
    const id = ++this.seq.mem
    this.memories.set(id, {
      id, agent_id: row.agent_id, kind: row.kind, text: row.text, tags: [...row.tags], weight: row.weight ?? 1, uses: 0,
      source: row.source ?? null, scope: row.scope ?? 'project', created_at: this.nowIso(), last_used_at: null, archived_at: null,
    })
    return id
  }
  async listMemories(agentId: string, opts: { limit?: number } = {}) {
    return clone([...this.memories.values()].filter((m) => m.agent_id === agentId && !m.archived_at).sort((a, b) => b.id - a.id).slice(0, opts.limit ?? 500))
  }
  async updateMemory(id: number, patch: Partial<MemoryRowDb>) {
    const m = this.memories.get(id)
    if (m) Object.assign(m, clone(patch))
  }

  // ── 自動測試 ──
  async getCiRun(runId: number) {
    return clone(this.ciRuns.get(runId) ?? null)
  }
  async upsertCiRun(row: Partial<CiRunRow> & Pick<CiRunRow, 'run_id' | 'branch' | 'sha' | 'event'>) {
    const prev = this.ciRuns.get(row.run_id)
    const base: CiRunRow = prev ?? {
      run_id: row.run_id, attempt: 1, branch: row.branch, sha: row.sha, event: row.event, commit_title: null, run_url: null, status: 'running',
      results: {}, failed_tests: [], failed_count: 0, qa_task_id: null, cto_task_id: null, started_at: this.nowIso(), finished_at: null,
    }
    this.ciRuns.set(row.run_id, { ...base, ...clone(row) })
  }
  async updateCiRun(runId: number, patch: Partial<CiRunRow>) {
    const r = this.ciRuns.get(runId)
    if (r) Object.assign(r, clone(patch))
  }
  async latestCiRun(event: string, since: string) {
    const rows = [...this.ciRuns.values()].filter((r) => r.event === event && r.started_at >= since).sort((a, b) => b.started_at.localeCompare(a.started_at))
    return clone(rows[0] ?? null)
  }

  // ── 設計素材 ──
  async insertDesignAsset(row: NewDesignAssetRow) {
    const id = ++this.seq.asset
    this.designAssets.set(id, {
      id, kind: row.kind, brief: clone(row.brief), mime: row.mime ?? null, data: row.data ?? null, url: row.url ?? null, width: row.width ?? null, height: row.height ?? null,
      status: row.status ?? 'draft', review: clone(row.review ?? null), task_id: row.task_id ?? null, created_by: row.created_by, created_at: this.nowIso(),
    })
    return id
  }
  async getDesignAsset(id: number) {
    return clone(this.designAssets.get(id) ?? null)
  }
  async updateDesignAsset(id: number, patch: Partial<DesignAssetRow>) {
    const a = this.designAssets.get(id)
    if (a) Object.assign(a, clone(patch))
  }
  async listDesignAssets(q: { status?: DesignAssetRow['status']; limit?: number } = {}) {
    return clone([...this.designAssets.values()].filter((a) => !q.status || a.status === q.status).sort((a, b) => b.id - a.id).slice(0, q.limit ?? 100))
  }

  // ── 排程執行紀錄 ──
  async insertDutyRun(row: { job: string; ok: boolean; result?: Json; error?: string | null; at?: string }) {
    const id = ++this.seq.duty
    this.dutyRuns.push({ id, job: row.job, ok: row.ok, result: clone(row.result ?? null), error: row.error ?? null, created_at: row.at ?? this.nowIso(), logged_at: null })
    return id
  }
  async listUnloggedDutyRuns(limit: number) {
    return clone(this.dutyRuns.filter((r) => !r.logged_at).slice(0, limit))
  }
  async markDutyRunsLogged(ids: number[], nowIso: string) {
    for (const r of this.dutyRuns) if (ids.includes(r.id)) r.logged_at = nowIso
  }
  async dutyRunSummary(since: string) {
    const out: Record<string, { last_at: string; ok: boolean; error: string | null; fails: number }> = {}
    for (const r of [...this.dutyRuns].sort((a, b) => a.id - b.id)) {
      const cur = out[r.job] ?? { last_at: r.created_at, ok: r.ok, error: r.error, fails: 0 }
      cur.last_at = r.created_at
      cur.ok = r.ok
      cur.error = r.error
      if (!r.ok && r.created_at >= since) cur.fails++
      out[r.job] = cur
    }
    return clone(out)
  }

  // ── 會議 ──
  async openMeeting(row: NewMeetingRow) {
    const open = [...this.meetings.values()].filter((m) => m.status === 'open')
    const kind: MeetingKind = row.kind ?? 'decisions'
    if (kind === 'decisions') {
      const d = open.find((m) => m.kind === 'decisions')
      if (d) return { meeting: clone(d), created: false }
    }
    const room = [1, 2].find((r) => !open.some((m) => m.room === r))
    if (room == null) return { meeting: null, created: false, busy: true }
    const m: MeetingRow = {
      id: randomUUID(), status: 'open', kind, room, topic: row.topic ?? '', attendees: clone(row.attendees ?? []), pm_command_id: row.pm_command_id ?? null,
      context: clone(row.context ?? null), typing: [], opened_by: row.opened_by, host: row.host, agenda: clone(row.agenda), agenda_version: 0, pos: 0, participants: clone(row.participants ?? {}),
      cursor: 0, last_human_at: null, closed_reason: null, outcome: null, created_at: this.nowIso(), closed_at: null,
    }
    this.meetings.set(m.id, m)
    return { meeting: clone(m), created: true }
  }
  async getMeeting(id: string) {
    return clone(this.meetings.get(id) ?? null)
  }
  async getOpenMeeting() {
    return clone([...this.meetings.values()].find((m) => m.status === 'open' && m.kind === 'decisions') ?? null)
  }
  async listOpenMeetings() {
    return clone([...this.meetings.values()].filter((m) => m.status === 'open').sort((a, b) => (a.room ?? 9) - (b.room ?? 9)))
  }
  async listMeetings(q: { kind?: MeetingKind; openedBy?: string; status?: MeetingRow['status']; limit?: number }) {
    return clone(
      [...this.meetings.values()]
        .filter((m) => (!q.kind || m.kind === q.kind) && (!q.openedBy || m.opened_by === q.openedBy) && (!q.status || m.status === q.status))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, q.limit ?? 20),
    )
  }
  async updateMeeting(id: string, patch: Partial<MeetingRow>, opts?: { ifStatus?: MeetingRow['status']; ifOutcomeNull?: boolean; ifAgendaVersion?: number }) {
    const m = this.meetings.get(id)
    if (!m || (opts?.ifStatus && m.status !== opts.ifStatus) || (opts?.ifOutcomeNull && m.outcome != null)) return false
    if (opts?.ifAgendaVersion != null && (m.agenda_version ?? 0) !== opts.ifAgendaVersion) return false
    const { agenda_version: _v, ...rest } = patch
    Object.assign(m, clone(rest))
    if ('agenda' in patch) m.agenda_version = (m.agenda_version ?? 0) + 1
    return true
  }
  async enqueueMeeting(row: { kind: MeetingQueueRow['kind']; input: Json }) {
    const q: MeetingQueueRow = { id: ++this.seq.queue, kind: row.kind, input: clone(row.input), created_at: this.nowIso(), started_at: null, meeting_id: null }
    this.meetingQueue.set(q.id, q)
    return clone(q)
  }
  async listMeetingQueue() {
    return clone([...this.meetingQueue.values()].filter((q) => !q.started_at).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id))
  }
  async startQueuedMeeting(id: number, nowIso: string) {
    const q = this.meetingQueue.get(id)
    if (!q || q.started_at) return false
    q.started_at = nowIso
    return true
  }
  async setQueuedMeetingId(id: number, meetingId: string | null) {
    const q = this.meetingQueue.get(id)
    if (q) q.meeting_id = meetingId
  }

  // ── 老闆通報 ──
  async insertAlert(row: NewOwnerAlertRow) {
    const a: OwnerAlertRow = { ...clone(row), id: ++this.seq.alert, pushed_at: row.pushed_at ?? null, push_result: clone(row.push_result ?? null), read_by: [] }
    this.alerts.set(a.id, a)
    return clone(a)
  }
  async updateAlert(id: number, patch: Partial<Pick<OwnerAlertRow, 'pushed_at' | 'push_result' | 'read_by' | 'meta'>>) {
    const a = this.alerts.get(id)
    if (a) Object.assign(a, clone(patch))
  }
  async listAlerts(q: AlertQuery) {
    const rows = [...this.alerts.values()].filter((a) =>
      (q.id == null || a.id === q.id) && (!q.dedupKey || a.dedup_key === q.dedupKey) && (!q.kind || a.kind === q.kind) && (!q.phase || a.phase === q.phase) &&
      (!q.recipient || a.recipients.includes(q.recipient)) && (!q.dueBy || (!a.pushed_at && a.push_due_at <= q.dueBy)) &&
      (!q.since || a.occurred_at >= q.since) && (!q.before || a.occurred_at < q.before) && (q.afterId == null || a.id > q.afterId) && (q.beforeId == null || a.id < q.beforeId) &&
      (q.pushed == null || (q.pushed ? !!a.pushed_at : !a.pushed_at)))
    rows.sort((a, b) => (q.order === 'asc' ? a.id - b.id : b.id - a.id))
    return clone(rows.slice(0, q.limit ?? 100))
  }
  async getAlertPrefs(username: string) {
    return clone(this.alertPrefs.get(username) ?? null)
  }
  async saveAlertPrefs(row: AlertPrefsRow) {
    this.alertPrefs.set(row.username, clone(row))
  }
  async upsertPushSub(row: Pick<PushSubRow, 'username' | 'endpoint' | 'keys'> & { user_agent?: string | null }) {
    const cur = [...this.pushSubs.values()].find((s) => s.endpoint === row.endpoint)
    if (cur) { Object.assign(cur, { username: row.username, keys: clone(row.keys), user_agent: row.user_agent ?? null, failed_at: null, fail_reason: null }); return }
    const id = ++this.seq.sub
    this.pushSubs.set(id, { id, username: row.username, endpoint: row.endpoint, keys: clone(row.keys), user_agent: row.user_agent ?? null, created_at: this.nowIso(), last_used_at: null, failed_at: null, fail_reason: null })
  }
  async listPushSubs(usernames: string[]) {
    return clone([...this.pushSubs.values()].filter((s) => usernames.includes(s.username) && !s.failed_at))
  }
  async updatePushSub(id: number, patch: Partial<Pick<PushSubRow, 'last_used_at' | 'failed_at' | 'fail_reason'>>) {
    const s = this.pushSubs.get(id)
    if (s) Object.assign(s, clone(patch))
  }
  async deletePushSub(username: string, endpoint: string) {
    for (const [id, s] of this.pushSubs) if (s.username === username && s.endpoint === endpoint) this.pushSubs.delete(id)
  }
  async ciStatusBySha(shas: string[], event?: string) {
    const out: Record<string, CiRunRow['status']> = {}
    const rows = [...this.ciRuns.values()].filter((r) => shas.includes(r.sha) && (event ? r.event === event : r.event !== 'smoke')).sort((a, b) => a.started_at.localeCompare(b.started_at) || a.run_id - b.run_id)
    for (const r of rows) out[r.sha] = r.status
    return out
  }
  async insertMeetingMessage(row: Pick<MeetingMessageRow, 'meeting_id' | 'speaker' | 'kind' | 'text'> & { meta?: Json }) {
    const m: MeetingMessageRow = { id: ++this.seq.msg, meeting_id: row.meeting_id, speaker: row.speaker, kind: row.kind, text: row.text, meta: clone(row.meta ?? null), created_at: this.nowIso() }
    this.meetingMessages.push(m)
    return clone(m)
  }
  async listMeetingMessages(meetingId: string, afterId = 0) {
    return clone(this.meetingMessages.filter((m) => m.meeting_id === meetingId && m.id > afterId))
  }
  async updateMeetingMessage(id: number, patch: Partial<Pick<MeetingMessageRow, 'meta' | 'text'>>) {
    const m = this.meetingMessages.find((x) => x.id === id)
    if (m) Object.assign(m, clone(patch))
  }
}

function devLabel(t: TaskRow): string {
  const p = (t.payload ?? {}) as Record<string, unknown>
  return String(p.tool ?? t.title).slice(0, 80)
}

export function devJobOf(t: TaskRow, parent: TaskRow | null): DevJob {
  const p = (t.payload ?? {}) as Record<string, unknown>
  const d = devStateOf(t.payload)
  const s = (v: unknown) => (v == null ? null : String(v))
  return {
    id: t.id, type: t.type, title: t.title, tool: s(p.tool), need: s(p.need), for_agent: s(p.for_agent), for_task: s(p.for_task),
    fails: Number(d?.fails ?? 0), last_error: d?.error ?? null, payload: t.payload,
    parent: parent ? { id: parent.id, title: parent.title, assignee: parent.assignee, detail: s((parent.payload as Record<string, unknown> | null)?.detail)?.slice(0, 1500) ?? null } : null,
  }
}
