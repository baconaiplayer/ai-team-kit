/**
 * Postgres 版 Store（`pg` 套件）。Supabase 也只是 Postgres，用 service role 那組資料庫連線就好，不需要 supabase-js。
 *
 *   const store = new PgStore({ connectionString: process.env.AITEAM_DATABASE_URL, schema: project.schema })
 *   const core = createAgentCore({ project, store })
 *
 * - 連線字串由專案注入（模組不讀任何環境變數、不放任何網址）。
 * - schema 預設 aiteam；共用資料庫時用 <key>_aiteam（migrations 裡的 aiteam 由 applyMigrations 換掉）。
 * - 每個方法一支 SQL，原子操作照 migration 的函數（每日上限、預算、本機開發佇列、待辦表）與帶條件的 UPDATE。
 * - 時間一律回 ISO 字串、numeric／bigint 一律回 number，跟記憶體版（./memory.ts）一模一樣；同一套測試兩邊都跑。
 */
import pg from 'pg'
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

const SCHEMA_RE = /^[a-z][a-z0-9_]{0,62}$/

const tsParser = pg.types.getTypeParser(1184)
const tsNoTzParser = pg.types.getTypeParser(1114)
/** 時間回 ISO、日期回 YYYY-MM-DD、numeric／bigint 回 number */
export const KIT_PG_TYPES = {
  getTypeParser(oid: number, format?: 'text' | 'binary') {
    if (oid === 1184) return (v: string) => (tsParser(v) as Date).toISOString()
    if (oid === 1114) return (v: string) => (tsNoTzParser(v) as Date).toISOString()
    if (oid === 1082) return (v: string) => v
    if (oid === 1700 || oid === 20) return (v: string) => Number(v)
    return pg.types.getTypeParser(oid, format as 'text')
  },
} as unknown as pg.CustomTypesConfig

type Cols = { json: Set<string>; allowed: Set<string> }
const cols = (allowed: string[], json: string[] = []): Cols => ({ allowed: new Set(allowed), json: new Set(json) })

const TASK = cols(
  ['created_by', 'assignee', 'type', 'title', 'payload', 'status', 'result', 'ref_type', 'ref_id', 'started_at', 'finished_at', 'due_at', 'priority', 'inbox_at', 'attempts', 'last_error', 'blocked_on', 'parent_task_id', 'origin_assignee', 'escalations', 'outcome', 'outcome_at'],
  ['payload', 'result', 'escalations', 'outcome'],
)
const ACTION = cols(['task_id', 'agent_id', 'action', 'level', 'input', 'result', 'status', 'approval_id', 'modified_by_owner', 'revert', 'reverted_at', 'reverted_by', 'action_log_id', 'summary'], ['input', 'result', 'revert'])
const APPROVAL = cols(['status', 'decided_by', 'decided_at', 'decision_note', 'edited_input', 'action_id', 'summary', 'input', 'expires_at'], ['input', 'edited_input'])
const PMCMD = cols(['source', 'target', 'text', 'status', 'reply', 'progress', 'created_by', 'created_by_owner', 'created_by_permissions', 'answered_via', 'started_at', 'done_at', 'meta'], ['progress', 'meta'])
const MEMORY = cols(['kind', 'text', 'tags', 'weight', 'uses', 'source', 'scope', 'last_used_at', 'archived_at'])
const DASSET = cols(['kind', 'brief', 'mime', 'data', 'url', 'width', 'height', 'status', 'review', 'task_id'], ['brief', 'review'])
const MEETING = cols(['status', 'host', 'agenda', 'pos', 'participants', 'cursor', 'last_human_at', 'closed_reason', 'outcome', 'closed_at', 'topic', 'attendees', 'context', 'typing', 'room'], ['agenda', 'participants', 'context'])
const ALERT = cols(['pushed_at', 'push_result', 'read_by', 'meta'], ['push_result', 'meta'])
const PUSHSUB = cols(['last_used_at', 'failed_at', 'fail_reason'])
const MMSG = cols(['meta', 'text'], ['meta'])
const CIRUN = cols(['attempt', 'branch', 'sha', 'event', 'commit_title', 'run_url', 'status', 'results', 'failed_tests', 'failed_count', 'qa_task_id', 'cto_task_id', 'started_at', 'finished_at'], ['results'])

function enc(c: Cols, k: string, v: unknown): unknown {
  if (c.json.has(k)) return v === undefined || v === null ? null : JSON.stringify(v)
  return v === undefined ? null : v
}

/** patch → "a = $3, b = $4::jsonb" */
function setClause(c: Cols, patch: Record<string, unknown>, start: number): { sql: string; vals: unknown[] } {
  const parts: string[] = []
  const vals: unknown[] = []
  for (const [k, v] of Object.entries(patch)) {
    if (!c.allowed.has(k)) continue
    vals.push(enc(c, k, v))
    parts.push(`${k} = $${start + vals.length - 1}${c.json.has(k) ? '::jsonb' : ''}`)
  }
  return { sql: parts.join(', '), vals }
}

export interface PgStoreOptions {
  /** 給連線字串（模組自己開 Pool）或直接給 Pool */
  connectionString?: string
  pool?: pg.Pool
  /** 預設 aiteam */
  schema?: string
  /** Pool 的連線上限，預設 4 */
  max?: number
}

export class PgStore implements Store {
  readonly pool: pg.Pool
  readonly schema: string
  private ownPool: boolean

  constructor(o: PgStoreOptions) {
    const schema = o.schema ?? 'aiteam'
    if (!SCHEMA_RE.test(schema)) throw new Error(`schema 名稱不合法：${schema}`)
    this.schema = schema
    if (o.pool) {
      this.pool = o.pool
      this.ownPool = false
    } else {
      if (!o.connectionString) throw new Error('PgStore 要 connectionString 或 pool')
      this.pool = new pg.Pool({ connectionString: o.connectionString, max: o.max ?? 4, types: KIT_PG_TYPES })
      this.ownPool = true
    }
  }

  async close() {
    if (this.ownPool) await this.pool.end()
  }

  /** schema 限定的表名或函數名 */
  t(name: string) {
    return `"${this.schema}".${name}`
  }

  async q<R = Record<string, unknown>>(sql: string, vals: unknown[] = []): Promise<R[]> {
    const r = await this.pool.query({ text: sql, values: vals, types: KIT_PG_TYPES })
    return r.rows as R[]
  }
  private async one<R>(sql: string, vals: unknown[] = []): Promise<R | null> {
    return ((await this.q<R>(sql, vals))[0] ?? null) as R | null
  }

  // ── 開關 ──
  async getFlag(key: string): Promise<FlagRow | null> {
    return this.one<FlagRow>(`SELECT key, enabled, state FROM ${this.t('feature_flags')} WHERE key = $1`, [key])
  }
  async insertFlagIfMissing(row: FlagRow) {
    const r = await this.q(
      `INSERT INTO ${this.t('feature_flags')} (key, enabled, state) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING RETURNING key`,
      [row.key, row.enabled, row.state ?? (row.enabled ? 'on' : 'off')],
    )
    return r.length > 0
  }

  async upsertFlag(row: FlagRow) {
    await this.q(`INSERT INTO ${this.t('feature_flags')} (key, enabled, state) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET enabled = EXCLUDED.enabled, state = EXCLUDED.state`, [row.key, row.enabled, row.state ?? (row.enabled ? 'on' : 'off')])
  }
  async listFlags() {
    return this.q<FlagRow>(`SELECT key, enabled, state FROM ${this.t('feature_flags')} ORDER BY key`)
  }

  async upsertRole(r: RoleRow) {
    await this.q(
      `INSERT INTO ${this.t('agent_roles')} (id, title, department, reports_to, duties, kpis, schedule, reads, tools, daily_caps, budget_month, red_lines, flag_key, enabled_by_default, stage, notes, tool_labels, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12::jsonb,$13,$14,$15,$16,$17::jsonb,$18)
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, department = EXCLUDED.department, reports_to = EXCLUDED.reports_to, duties = EXCLUDED.duties,
         kpis = EXCLUDED.kpis, schedule = EXCLUDED.schedule, reads = EXCLUDED.reads, tools = EXCLUDED.tools, daily_caps = EXCLUDED.daily_caps,
         budget_month = EXCLUDED.budget_month, red_lines = EXCLUDED.red_lines, flag_key = EXCLUDED.flag_key, enabled_by_default = EXCLUDED.enabled_by_default,
         stage = EXCLUDED.stage, notes = EXCLUDED.notes, tool_labels = EXCLUDED.tool_labels, synced_at = EXCLUDED.synced_at`,
      [r.id, r.title, r.department, r.reports_to, r.duties, JSON.stringify(r.kpis), r.schedule, JSON.stringify(r.reads), JSON.stringify(r.tools), JSON.stringify(r.daily_caps),
        r.budget_month, JSON.stringify(r.red_lines), r.flag_key, r.enabled_by_default, r.stage, r.notes, JSON.stringify(r.tool_labels), r.synced_at],
    )
  }

  // ── 任務 ──
  async insertTask(row: NewTaskRow): Promise<TaskRow> {
    const r = await this.one<TaskRow>(
      `INSERT INTO ${this.t('agent_tasks')} (created_by, assignee, type, title, payload, status, started_at, ref_type, ref_id, due_at, priority, origin_assignee, parent_task_id, blocked_on)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [row.created_by, row.assignee, row.type, row.title, enc(TASK, 'payload', row.payload), row.status, row.started_at, row.ref_type, row.ref_id, row.due_at, row.priority,
        row.origin_assignee, row.parent_task_id, row.blocked_on ?? null],
    )
    return r!
  }
  async getTask(id: string) {
    return this.one<TaskRow>(`SELECT * FROM ${this.t('agent_tasks')} WHERE id = $1`, [id])
  }
  async updateTask(id: string, patch: Partial<TaskRow>, opts?: TaskUpdateGuard) {
    const s = setClause(TASK, patch as Record<string, unknown>, 2)
    if (!s.sql) return (await this.getTask(id)) != null
    const vals: unknown[] = [id, ...s.vals]
    let where = 'id = $1'
    if (opts?.ifStatus) { vals.push(opts.ifStatus); where += ` AND status = $${vals.length}` }
    if (opts?.ifAttempts != null) { vals.push(opts.ifAttempts); where += ` AND attempts = $${vals.length}` }
    const r = await this.q(`UPDATE ${this.t('agent_tasks')} SET ${s.sql} WHERE ${where} RETURNING id`, vals)
    return r.length > 0
  }
  async listTasks(q: TaskQuery): Promise<TaskRow[]> {
    const w: string[] = []
    const v: unknown[] = []
    const add = (sql: (n: string) => string, val: unknown) => { v.push(val); w.push(sql(`$${v.length}`)) }
    if (q.ids) add((n) => `id = ANY(${n}::uuid[])`, q.ids)
    if (q.status) add((n) => `status = ANY(${n}::text[])`, q.status)
    if (q.assignee) add((n) => `assignee = ${n}`, q.assignee)
    if (q.type) add((n) => `type = ${n}`, q.type)
    if (q.types) add((n) => `type = ANY(${n}::text[])`, q.types)
    if (q.notTypes) add((n) => `NOT (type = ANY(${n}::text[]))`, q.notTypes)
    if (q.blockedOn === null) w.push('blocked_on IS NULL')
    else if (q.blockedOn !== undefined) add((n) => `blocked_on = ${n}`, q.blockedOn)
    if (q.parentTaskId) add((n) => `parent_task_id = ${n}`, q.parentTaskId)
    if (q.inboxed === true) w.push('inbox_at IS NOT NULL')
    if (q.inboxed === false) w.push('inbox_at IS NULL')
    if (q.dueBefore) add((n) => `due_at < ${n}`, q.dueBefore)
    if (q.createdBefore) add((n) => `created_at < ${n}`, q.createdBefore)
    if (q.createdAfter) add((n) => `created_at >= ${n}`, q.createdAfter)
    if (q.refType) add((n) => `ref_type = ${n}`, q.refType)
    if (q.refId) add((n) => `ref_id = ${n}`, q.refId)
    if (q.payloadContains) add((n) => `payload @> ${n}::jsonb`, JSON.stringify(q.payloadContains))
    if (q.payloadHas) add((n) => `payload ? ${n}`, q.payloadHas)
    const order =
      q.order === 'inbox' ? `(priority = 'urgent') DESC, due_at ASC NULLS LAST, created_at ASC` : q.order === 'created_desc' ? 'created_at DESC' : 'created_at ASC'
    let sql = `SELECT * FROM ${this.t('agent_tasks')}${w.length ? ` WHERE ${w.join(' AND ')}` : ''} ORDER BY ${order}`
    if (q.limit != null) { v.push(q.limit); sql += ` LIMIT $${v.length}` }
    return this.q<TaskRow>(sql, v)
  }
  async deleteTask(id: string) {
    await this.q(`DELETE FROM ${this.t('agent_tasks')} WHERE id = $1`, [id])
  }

  // ── 動作紀錄 ──
  async insertAction(row: NewActionRow) {
    const r = await this.one<{ id: number }>(
      `INSERT INTO ${this.t('agent_actions')} (task_id, agent_id, action, level, input, result, status, approval_id, modified_by_owner, revert, summary)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10::jsonb,$11) RETURNING id`,
      [row.task_id, row.agent_id, row.action, row.level, enc(ACTION, 'input', row.input), enc(ACTION, 'result', row.result), row.status, row.approval_id, row.modified_by_owner,
        enc(ACTION, 'revert', row.revert), row.summary],
    )
    return r!.id
  }
  async getAction(id: number) {
    return this.one<ActionRow>(`SELECT * FROM ${this.t('agent_actions')} WHERE id = $1`, [id])
  }
  async updateAction(id: number, patch: Partial<ActionRow>) {
    const s = setClause(ACTION, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('agent_actions')} SET ${s.sql} WHERE id = $1`, [id, ...s.vals])
  }
  async updateActionIfStatus(id: number, status: ActionRow['status'], patch: Partial<ActionRow>) {
    const s = setClause(ACTION, patch as Record<string, unknown>, 3)
    if (!s.sql) return false
    const r = await this.q(`UPDATE ${this.t('agent_actions')} SET ${s.sql} WHERE id = $1 AND status = $2 RETURNING id`, [id, status, ...s.vals])
    return r.length > 0
  }
  async findWindowAction(agentId: string, action: string, window: string, windowStart: string) {
    return this.one<ActionRow>(
      `SELECT * FROM ${this.t('agent_actions')} WHERE agent_id = $1 AND action = $2 AND input ->> 'aggregate' = $3 AND input ->> 'window_start' = $4 LIMIT 1`,
      [agentId, action, window, windowStart],
    )
  }
  async updateActionIfRuns(id: number, patch: Partial<ActionRow>, prevRuns: number | null) {
    const s = setClause(ACTION, patch as Record<string, unknown>, 2)
    if (!s.sql) return false
    const vals = [id, ...s.vals]
    let cond = `result -> 'runs' IS NULL`
    if (prevRuns != null) { vals.push(String(prevRuns)); cond = `result ->> 'runs' = $${vals.length}` }
    const r = await this.q(`UPDATE ${this.t('agent_actions')} SET ${s.sql} WHERE id = $1 AND ${cond} RETURNING id`, vals)
    return r.length > 0
  }
  async listActions(q: { agentId?: string; taskId?: string; action?: string; since?: string; limit?: number }) {
    const w: string[] = []
    const v: unknown[] = []
    if (q.agentId) { v.push(q.agentId); w.push(`agent_id = $${v.length}`) }
    if (q.taskId) { v.push(q.taskId); w.push(`task_id = $${v.length}`) }
    if (q.action) { v.push(q.action); w.push(`action = $${v.length}`) }
    if (q.since) { v.push(q.since); w.push(`created_at >= $${v.length}`) }
    let sql = `SELECT * FROM ${this.t('agent_actions')}${w.length ? ` WHERE ${w.join(' AND ')}` : ''} ORDER BY id`
    if (q.limit != null) { v.push(q.limit); sql += ` LIMIT $${v.length}` }
    return this.q<ActionRow>(sql, v)
  }

  async insertActionLog(row: ActionLogRow) {
    const r = await this.one<{ id: number }>(
      `INSERT INTO ${this.t('action_logs')} (actor, actor_role, action, target_type, target_id, detail, status) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING id`,
      [row.actor, row.actor_role, row.action, row.target_type, row.target_id, JSON.stringify(row.detail ?? null), row.status],
    )
    return r?.id ?? null
  }
  async updateActionLogDetail(id: number, detail: Json) {
    await this.q(`UPDATE ${this.t('action_logs')} SET detail = $2::jsonb WHERE id = $1`, [id, JSON.stringify(detail)])
  }

  // ── 每日上限、預算、等級 ──
  async dailyCountTry(agentId: string, action: string, cap: number | null, day: string) {
    const r = await this.one<{ n: number | null }>(`SELECT ${this.t('agent_daily_count_try')}($1, $2, $3, $4::date) AS n`, [agentId, action, cap, day])
    return r?.n ?? null
  }
  async getBudget(agentId: string, month: string) {
    return this.one<BudgetRow>(`SELECT agent_id, month, budget, spent, wishlist FROM ${this.t('agent_budgets')} WHERE agent_id = $1 AND month = $2::date`, [agentId, month])
  }
  async addBudgetWish(agentId: string, month: string, budget: number, item: Record<string, unknown>) {
    await this.q(`SELECT ${this.t('agent_budget_wish')}($1, $2::date, $3, $4::jsonb)`, [agentId, month, budget, JSON.stringify(item)])
  }
  async addBudgetSpent(agentId: string, month: string, budget: number, amount: number) {
    await this.q(`SELECT ${this.t('agent_budget_add_spent')}($1, $2::date, $3, $4)`, [agentId, month, budget, amount])
  }
  async reserveBudget(agentId: string, month: string, budget: number, amount: number) {
    const r = await this.one<{ ok: boolean }>(`SELECT ${this.t('agent_budget_reserve')}($1, $2::date, $3, $4) AS ok`, [agentId, month, budget, amount])
    return !!r?.ok
  }
  async getLevelOverride(agentId: string, action: string) {
    const r = await this.one<{ level: ActionLevel }>(`SELECT level FROM ${this.t('agent_level_overrides')} WHERE agent_id = $1 AND action = $2`, [agentId, action])
    return r?.level ?? null
  }

  async setLevelOverride(agentId: string, action: string, level: ActionLevel, by: string, reason: string | null = null) {
    await this.q(`INSERT INTO ${this.t('agent_level_overrides')} (agent_id, action, level, changed_by, reason) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (agent_id, action) DO UPDATE SET level = EXCLUDED.level, changed_by = EXCLUDED.changed_by, reason = EXCLUDED.reason, changed_at = now()`, [agentId, action, level, by, reason])
  }
  async listLevelOverrides() {
    return this.q<{ agent_id: string; action: string; level: ActionLevel }>(`SELECT agent_id, action, level FROM ${this.t('agent_level_overrides')} ORDER BY agent_id, action`)
  }

  // ── 待確認 ──
  async insertApproval(row: NewApprovalRow) {
    // short_code 有部分唯一索引（pending 裡不重複），撞到就重抽（預設值每次都不一樣）
    for (let i = 0; i < 5; i++) {
      try {
        const r = await this.one<ApprovalRow>(
          `INSERT INTO ${this.t('agent_approvals')} (task_id, agent_id, action, summary, input, expires_at, estimated_cost) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7) RETURNING *`,
          [row.task_id, row.agent_id, row.action, row.summary, JSON.stringify(row.input ?? null), row.expires_at, row.estimated_cost ?? null],
        )
        return r!
      } catch (e) {
        if (i < 4 && /uq_aiteam_approvals_code_pending/.test(String((e as Error).message))) continue
        throw e
      }
    }
    throw new Error('待確認短碼一直撞號')
  }
  async getApproval(id: string) {
    return this.one<ApprovalRow>(`SELECT * FROM ${this.t('agent_approvals')} WHERE id = $1`, [id])
  }
  async findApprovalsByCode(code: string) {
    return this.q<ApprovalRow>(`SELECT * FROM ${this.t('agent_approvals')} WHERE short_code = $1 ORDER BY created_at DESC`, [code])
  }
  async updateApprovalIfPending(id: string, patch: Partial<ApprovalRow>) {
    const s = setClause(APPROVAL, patch as Record<string, unknown>, 2)
    if (!s.sql) return false
    const r = await this.q(`UPDATE ${this.t('agent_approvals')} SET ${s.sql} WHERE id = $1 AND status = 'pending' RETURNING id`, [id, ...s.vals])
    return r.length > 0
  }
  async updateApproval(id: string, patch: Partial<ApprovalRow>) {
    const s = setClause(APPROVAL, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('agent_approvals')} SET ${s.sql} WHERE id = $1`, [id, ...s.vals])
  }
  async countPendingApprovals(taskId: string, exceptId?: string) {
    const r = await this.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${this.t('agent_approvals')} WHERE task_id = $1 AND status = 'pending' AND ($2::uuid IS NULL OR id <> $2::uuid)`,
      [taskId, exceptId ?? null],
    )
    return r?.n ?? 0
  }
  async listApprovalsByTask(taskId: string) {
    return this.q<ApprovalRow>(`SELECT * FROM ${this.t('agent_approvals')} WHERE task_id = $1 ORDER BY created_at DESC`, [taskId])
  }
  async expirePendingApprovals(nowIso: string) {
    return this.q<ApprovalRow>(`UPDATE ${this.t('agent_approvals')} SET status = 'expired' WHERE status = 'pending' AND expires_at < $1 RETURNING *`, [nowIso])
  }
  async listPendingApprovals(nowIso: string) {
    return this.q<ApprovalRow>(`SELECT * FROM ${this.t('agent_approvals')} WHERE status = 'pending' AND expires_at > $1 ORDER BY created_at DESC`, [nowIso])
  }
  async listApprovedWithoutAction(decidedBefore: string, limit = 50) {
    return this.q<ApprovalRow>(
      `SELECT * FROM ${this.t('agent_approvals')} WHERE status = 'approved' AND action_id IS NULL AND decided_at < $1 ORDER BY decided_at LIMIT $2`,
      [decidedBefore, limit],
    )
  }

  // ── 設定 ──
  async getSetting(agentId: string, key: string) {
    return this.one<SettingRow>(`SELECT * FROM ${this.t('agent_settings')} WHERE agent_id = $1 AND key = $2`, [agentId, key])
  }
  async setSetting(agentId: string, key: string, value: Json, by: string | null = null, taskId: string | null = null) {
    await this.q(
      `INSERT INTO ${this.t('agent_settings')} (agent_id, key, value, updated_by, task_id, updated_at) VALUES ($1,$2,$3::jsonb,$4,$5,now())
       ON CONFLICT (agent_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, task_id = EXCLUDED.task_id, updated_at = now()`,
      [agentId, key, JSON.stringify(value), by, taskId],
    )
  }
  async listSettings(agentId: string, prefix: string) {
    return this.q<SettingRow>(`SELECT * FROM ${this.t('agent_settings')} WHERE agent_id = $1 AND starts_with(key, $2) ORDER BY key`, [agentId, prefix])
  }

  // ── AI 呼叫 ──
  async insertAiCall(row: AiCallRow) {
    const int = (n: unknown) => (n == null || !Number.isFinite(Number(n)) ? null : Math.max(0, Math.round(Number(n))))
    await this.q(
      `INSERT INTO ${this.t('agent_ai_calls')} (agent_id, purpose, via, model, cost_usd, difficulty, input_tokens, output_tokens, ok, task_type, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [row.agent_id, row.purpose, row.via, row.model, row.cost_usd ?? 0, row.difficulty ?? null, int(row.input_tokens), int(row.output_tokens), row.ok ?? null, row.task_type ?? null, row.error ?? null],
    )
  }
  async listAiCalls(q: { since: string; until?: string; limit?: number }) {
    return this.q<AiCallRow & { created_at: string }>(
      `SELECT agent_id, purpose, via, model, cost_usd, difficulty, input_tokens, output_tokens, ok, task_type, error, created_at FROM ${this.t('agent_ai_calls')}
       WHERE created_at >= $1 AND ($2::timestamptz IS NULL OR created_at < $2) ORDER BY created_at, id LIMIT $3`,
      [q.since, q.until ?? null, q.limit ?? 50_000],
    )
  }
  async countAiCalls(q: { since: string; purposePrefix?: string; via?: AiCallRow['via'] }) {
    const r = await this.one<{ calls: number; usd: number }>(
      `SELECT count(*)::int AS calls, coalesce(round(sum(cost_usd), 4), 0) AS usd FROM ${this.t('agent_ai_calls')}
       WHERE created_at >= $1 AND error IS NULL AND ($2::text IS NULL OR starts_with(purpose, $2)) AND ($3::text IS NULL OR via = $3)`,
      [q.since, q.purposePrefix ?? null, q.via ?? null],
    )
    return { calls: r?.calls ?? 0, usd: Number(r?.usd ?? 0) }
  }
  async getAiCap(month: string) {
    return this.one<AiCapRow>(`SELECT month, day_calls, month_calls, day_usd, month_usd FROM ${this.t('agent_ai_caps')} WHERE month = $1::date`, [month])
  }
  async upsertAiCap(r: AiCapRow) {
    await this.q(
      `INSERT INTO ${this.t('agent_ai_caps')} (month, day_calls, month_calls, day_usd, month_usd) VALUES ($1::date,$2,$3,$4,$5)
       ON CONFLICT (month) DO UPDATE SET day_calls = EXCLUDED.day_calls, month_calls = EXCLUDED.month_calls, day_usd = EXCLUDED.day_usd, month_usd = EXCLUDED.month_usd, updated_at = now()`,
      [r.month, r.day_calls, r.month_calls, r.day_usd, r.month_usd],
    )
  }

  // ── 本機開發佇列 ──
  async devClaim(worker: string, nowIso: string, opts: { stuckHours?: number; maxFails?: number } = {}) {
    const r = await this.one<{ j: DevJob | null }>(`SELECT ${this.t('agent_dev_claim')}($1, $2, $3, $4) AS j`, [worker, nowIso, opts.stuckHours ?? 3, opts.maxFails ?? 2])
    const j = r?.j ?? null
    return j ? { ...j, fails: Number(j.fails ?? 0), last_error: j.last_error ?? null } : null
  }
  async devHeartbeat(taskId: string, nowIso: string) {
    const r = await this.one<{ ok: boolean }>(`SELECT ${this.t('agent_dev_heartbeat')}($1, $2) AS ok`, [taskId, nowIso])
    return !!r?.ok
  }
  async devDone(taskId: string, p: { commit: string; summary: string; files: string[] }, nowIso: string) {
    const r = await this.one<{ ok: boolean }>(`SELECT ${this.t('agent_dev_done')}($1, $2, $3, $4::jsonb, $5) AS ok`, [taskId, p.commit, p.summary, JSON.stringify(p.files), nowIso])
    return !!r?.ok
  }
  async devFail(taskId: string, reason: string, nowIso: string, opts: { maxFails?: number } = {}) {
    const r = await this.one<{ s: 'queued' | 'failed' | null }>(`SELECT ${this.t('agent_dev_fail')}($1, $2, $3, $4) AS s`, [taskId, reason, nowIso, opts.maxFails ?? 2])
    return r?.s ?? null
  }

  // ── 本機待辦表 ──
  async insertLocalJob(row: { kind: string; ref?: string | null; input?: Json }) {
    const r = await this.one<LocalJobRow>(
      `INSERT INTO ${this.t('ai_local_jobs')} (kind, ref, input) VALUES ($1,$2,$3::jsonb)
       RETURNING id, kind, ref, input, status, result, error, attempts, claimed_at, claimed_by, done_at, created_at`,
      [row.kind, row.ref ?? null, JSON.stringify(row.input ?? {})],
    )
    return r!
  }
  async claimLocalJobs(kinds: string[] | null, worker: string, limit: number, nowIso: string) {
    return this.q<LocalJobRow>(
      `SELECT id, kind, ref, input, status, result, error, attempts, claimed_at, claimed_by, done_at, created_at FROM ${this.t('ai_local_job_claim')}($1, $2, $3, $4) ORDER BY created_at, id`,
      [kinds?.length ? kinds : null, worker, limit, nowIso],
    )
  }
  async finishLocalJob(id: number, p: { result?: Json; error?: string | null }, nowIso: string) {
    const r = p.error
      ? await this.one<{ status: 'failed' }>(`UPDATE ${this.t('ai_local_jobs')} SET status = 'failed', error = left($2, 1000), done_at = $3 WHERE id = $1 AND status IN ('claimed', 'queued') RETURNING status`, [id, p.error, nowIso])
      : await this.one<{ status: 'done' }>(`UPDATE ${this.t('ai_local_jobs')} SET status = 'done', result = $2::jsonb, error = NULL, done_at = $3 WHERE id = $1 AND status IN ('claimed', 'queued') RETURNING status`, [id, JSON.stringify(p.result ?? {}), nowIso])
    return r?.status ?? null
  }
  async countLocalJobs() {
    const rows = await this.q<{ kind: string; status: string; n: number }>(`SELECT kind, status, count(*)::int AS n FROM ${this.t('ai_local_jobs')} WHERE status IN ('queued', 'claimed') GROUP BY 1, 2`)
    const out: Record<string, Record<string, number>> = {}
    for (const r of rows) (out[r.kind] ??= {})[r.status] = r.n
    return out
  }

  // ── 指令信箱 ──
  async insertPmCommand(row: NewPmCommandRow) {
    const r = await this.one<PmCommandRow>(
      `INSERT INTO ${this.t('pm_commands')} (source, target, text, created_by, created_by_owner, created_by_permissions, status, reply, meta, done_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb, CASE WHEN $7 = 'done' THEN now() END) RETURNING *`,
      [row.source ?? 'chat', row.target ?? 'pm', row.text, row.created_by ?? null, !!row.created_by_owner, row.created_by_permissions ?? null, row.status ?? 'queued', row.reply ?? null, JSON.stringify(row.meta ?? {})],
    )
    return r!
  }
  async getPmCommand(id: number) {
    return this.one<PmCommandRow>(`SELECT * FROM ${this.t('pm_commands')} WHERE id = $1`, [id])
  }
  async claimPmCommands(limit: number, nowIso: string, target = 'pm') {
    return this.q<PmCommandRow>(
      `WITH picked AS (
         SELECT id FROM ${this.t('pm_commands')} WHERE status = 'queued' AND target = $3 ORDER BY created_at, id LIMIT greatest(1, least($1::int, 10)) FOR UPDATE SKIP LOCKED)
       UPDATE ${this.t('pm_commands')} c SET status = 'planning', started_at = $2, answered_via = 'local' FROM picked WHERE c.id = picked.id RETURNING c.*`,
      [limit, nowIso, target],
    ).then((rows) => rows.sort((a, b) => a.id - b.id))
  }
  async updatePmCommand(id: number, patch: Partial<PmCommandRow>) {
    const s = setClause(PMCMD, patch as Record<string, unknown>, 2)
    if (!s.sql) return this.getPmCommand(id)
    return this.one<PmCommandRow>(`UPDATE ${this.t('pm_commands')} SET ${s.sql} WHERE id = $1 RETURNING *`, [id, ...s.vals])
  }
  async pmHistory(createdBy: string, opts: { beforeId?: number; q?: string; limit: number; target?: string }) {
    const kw = (opts.q ?? '').replace(/[%_\\]/g, ' ').trim().slice(0, 50)
    return this.q<PmCommandRow>(
      `SELECT * FROM ${this.t('pm_commands')} WHERE created_by = $1 AND status = 'done' AND target = $2 AND ($3::bigint IS NULL OR id < $3)
         AND ($4::text = '' OR text ILIKE '%' || $4 || '%' OR coalesce(reply, '') ILIKE '%' || $4 || '%') ORDER BY id DESC LIMIT $5`,
      [createdBy, opts.target ?? 'pm', opts.beforeId ?? null, kw, opts.limit],
    )
  }
  async countPmCommands(status: PmCommandStatus) {
    const r = await this.one<{ n: number }>(`SELECT count(*)::int AS n FROM ${this.t('pm_commands')} WHERE status = $1`, [status])
    return r?.n ?? 0
  }

  // ── 員工記憶 ──
  async insertMemory(row: NewMemoryRow) {
    const r = await this.one<{ id: number }>(
      `INSERT INTO ${this.t('agent_memory')} (agent_id, kind, text, tags, weight, source, scope) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [row.agent_id, row.kind, row.text, row.tags, row.weight ?? 1, row.source ?? null, row.scope ?? 'project'],
    )
    return r!.id
  }
  async listMemories(agentId: string, opts: { limit?: number } = {}) {
    return this.q<MemoryRowDb>(`SELECT * FROM ${this.t('agent_memory')} WHERE agent_id = $1 AND archived_at IS NULL ORDER BY id DESC LIMIT $2`, [agentId, opts.limit ?? 500])
  }
  async updateMemory(id: number, patch: Partial<MemoryRowDb>) {
    const s = setClause(MEMORY, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('agent_memory')} SET ${s.sql} WHERE id = $1`, [id, ...s.vals])
  }

  // ── 自動測試 ──
  async getCiRun(runId: number) {
    return this.one<CiRunRow>(`SELECT * FROM ${this.t('ci_runs')} WHERE run_id = $1`, [runId])
  }
  async upsertCiRun(row: Partial<CiRunRow> & Pick<CiRunRow, 'run_id' | 'branch' | 'sha' | 'event'>) {
    const keys = Object.keys(row).filter((k) => k === 'run_id' || CIRUN.allowed.has(k))
    const vals = keys.map((k) => enc(CIRUN, k, (row as Record<string, unknown>)[k]))
    const ph = keys.map((k, i) => `$${i + 1}${CIRUN.json.has(k) ? '::jsonb' : ''}`)
    const upd = keys.filter((k) => k !== 'run_id').map((k) => `${k} = EXCLUDED.${k}`)
    await this.q(
      `INSERT INTO ${this.t('ci_runs')} (${keys.join(', ')}) VALUES (${ph.join(', ')}) ON CONFLICT (run_id) DO ${upd.length ? `UPDATE SET ${upd.join(', ')}` : 'NOTHING'}`,
      vals,
    )
  }
  async updateCiRun(runId: number, patch: Partial<CiRunRow>) {
    const s = setClause(CIRUN, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('ci_runs')} SET ${s.sql} WHERE run_id = $1`, [runId, ...s.vals])
  }
  async latestCiRun(event: string, since: string) {
    return this.one<CiRunRow>(`SELECT * FROM ${this.t('ci_runs')} WHERE event = $1 AND started_at >= $2 ORDER BY started_at DESC LIMIT 1`, [event, since])
  }

  // ── 設計素材 ──
  async insertDesignAsset(row: NewDesignAssetRow) {
    const r = await this.one<{ id: number }>(
      `INSERT INTO ${this.t('design_assets')} (kind, brief, mime, data, url, width, height, status, review, task_id, created_by) VALUES ($1,$2::jsonb,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11) RETURNING id`,
      [row.kind, JSON.stringify(row.brief ?? {}), row.mime ?? null, row.data ?? null, row.url ?? null, row.width ?? null, row.height ?? null, row.status ?? 'draft', JSON.stringify(row.review ?? null), row.task_id ?? null, row.created_by],
    )
    return r!.id
  }
  async getDesignAsset(id: number) {
    return this.one<DesignAssetRow>(`SELECT * FROM ${this.t('design_assets')} WHERE id = $1`, [id])
  }
  async updateDesignAsset(id: number, patch: Partial<DesignAssetRow>) {
    const s = setClause(DASSET, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('design_assets')} SET ${s.sql} WHERE id = $1`, [id, ...s.vals])
  }
  async listDesignAssets(q: { status?: DesignAssetRow['status']; limit?: number } = {}) {
    return this.q<DesignAssetRow>(`SELECT * FROM ${this.t('design_assets')} WHERE ($1::text IS NULL OR status = $1) ORDER BY id DESC LIMIT $2`, [q.status ?? null, q.limit ?? 100])
  }

  // ── 排程執行紀錄 ──
  async insertDutyRun(row: { job: string; ok: boolean; result?: Json; error?: string | null; at?: string }) {
    const r = await this.one<{ id: number }>(`INSERT INTO ${this.t('duty_job_runs')} (job, ok, result, error, created_at) VALUES ($1,$2,$3::jsonb,$4,coalesce($5::timestamptz, now())) RETURNING id`, [row.job, row.ok, JSON.stringify(row.result ?? null), row.error ?? null, row.at ?? null])
    return r!.id
  }
  async listUnloggedDutyRuns(limit: number) {
    return this.q<DutyRunRow>(`SELECT * FROM ${this.t('duty_job_runs')} WHERE logged_at IS NULL ORDER BY id LIMIT $1`, [limit])
  }
  async markDutyRunsLogged(ids: number[], nowIso: string) {
    if (ids.length) await this.q(`UPDATE ${this.t('duty_job_runs')} SET logged_at = $2 WHERE id = ANY($1::bigint[])`, [ids, nowIso])
  }
  async dutyRunSummary(since: string) {
    const rows = await this.q<{ job: string; last_at: string; ok: boolean; error: string | null; fails: number }>(
      `SELECT DISTINCT ON (job) job, created_at AS last_at, ok, error,
         (SELECT count(*)::int FROM ${this.t('duty_job_runs')} f WHERE f.job = r.job AND NOT f.ok AND f.created_at >= $1) AS fails
       FROM ${this.t('duty_job_runs')} r ORDER BY job, id DESC`,
      [since],
    )
    return Object.fromEntries(rows.map((r) => [r.job, { last_at: r.last_at, ok: r.ok, error: r.error, fails: r.fails }]))
  }

  // ── 會議 ──
  async openMeeting(row: NewMeetingRow) {
    const kind: MeetingKind = row.kind ?? 'decisions'
    for (const room of [1, 2]) {
      try {
        const m = await this.one<MeetingRow>(
          `INSERT INTO ${this.t('owner_meetings')} (opened_by, host, agenda, kind, room, topic, attendees, pm_command_id, context, participants)
           VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb) RETURNING *`,
          [row.opened_by, row.host, JSON.stringify(row.agenda), kind, room, row.topic ?? '', row.attendees ?? [], row.pm_command_id ?? null, JSON.stringify(row.context ?? null), JSON.stringify(row.participants ?? {})],
        )
        return { meeting: m!, created: true }
      } catch (e) {
        const msg = String((e as Error).message)
        if (/uq_aiteam_meetings_one_decisions/.test(msg)) return { meeting: (await this.getOpenMeeting())!, created: false }
        if (!/uq_aiteam_meetings_room_open/.test(msg)) throw e
      }
    }
    return { meeting: null, created: false, busy: true }
  }
  async getMeeting(id: string) {
    return this.one<MeetingRow>(`SELECT * FROM ${this.t('owner_meetings')} WHERE id = $1`, [id])
  }
  async getOpenMeeting() {
    return this.one<MeetingRow>(`SELECT * FROM ${this.t('owner_meetings')} WHERE status = 'open' AND kind = 'decisions' LIMIT 1`)
  }
  async listOpenMeetings() {
    return this.q<MeetingRow>(`SELECT * FROM ${this.t('owner_meetings')} WHERE status = 'open' ORDER BY room NULLS LAST`)
  }
  async listMeetings(q: { kind?: MeetingKind; openedBy?: string; status?: MeetingRow['status']; limit?: number }) {
    return this.q<MeetingRow>(
      `SELECT * FROM ${this.t('owner_meetings')} WHERE ($1::text IS NULL OR kind = $1) AND ($2::text IS NULL OR opened_by = $2) AND ($3::text IS NULL OR status = $3) ORDER BY created_at DESC LIMIT $4`,
      [q.kind ?? null, q.openedBy ?? null, q.status ?? null, q.limit ?? 20],
    )
  }
  async updateMeeting(id: string, patch: Partial<MeetingRow>, opts?: { ifStatus?: MeetingRow['status']; ifOutcomeNull?: boolean; ifAgendaVersion?: number }) {
    const s = setClause(MEETING, patch as Record<string, unknown>, 2)
    if (!s.sql) return false
    const vals = [id, ...s.vals]
    let where = 'id = $1'
    if (opts?.ifStatus) { vals.push(opts.ifStatus); where += ` AND status = $${vals.length}` }
    if (opts?.ifOutcomeNull) where += ' AND outcome IS NULL'
    if (opts?.ifAgendaVersion != null) { vals.push(opts.ifAgendaVersion); where += ` AND agenda_version = $${vals.length}` }
    const bump = 'agenda' in patch ? ', agenda_version = agenda_version + 1' : ''
    return (await this.q(`UPDATE ${this.t('owner_meetings')} SET ${s.sql}${bump} WHERE ${where} RETURNING id`, vals)).length > 0
  }
  async enqueueMeeting(row: { kind: MeetingQueueRow['kind']; input: Json }) {
    return (await this.one<MeetingQueueRow>(`INSERT INTO ${this.t('owner_meeting_queue')} (kind, input) VALUES ($1, $2::jsonb) RETURNING *`, [row.kind, JSON.stringify(row.input ?? {})]))!
  }
  async listMeetingQueue() {
    return this.q<MeetingQueueRow>(`SELECT * FROM ${this.t('owner_meeting_queue')} WHERE started_at IS NULL ORDER BY created_at, id`)
  }
  async startQueuedMeeting(id: number, nowIso: string) {
    return (await this.q(`UPDATE ${this.t('owner_meeting_queue')} SET started_at = $2 WHERE id = $1 AND started_at IS NULL RETURNING id`, [id, nowIso])).length > 0
  }
  async setQueuedMeetingId(id: number, meetingId: string | null) {
    await this.q(`UPDATE ${this.t('owner_meeting_queue')} SET meeting_id = $2 WHERE id = $1`, [id, meetingId])
  }

  // ── 老闆通報 ──
  async insertAlert(row: NewOwnerAlertRow) {
    return (await this.one<OwnerAlertRow>(
      `INSERT INTO ${this.t('owner_alerts')} (level, kind, dedup_key, phase, title, body, refers_to, fingerprint, recipients, occurred_at, push_due_at, meta, pushed_at, push_result)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb) RETURNING *`,
      [row.level, row.kind, row.dedup_key, row.phase, row.title, row.body, row.refers_to, row.fingerprint, row.recipients, row.occurred_at, row.push_due_at, JSON.stringify(row.meta ?? {}), row.pushed_at ?? null, row.push_result == null ? null : JSON.stringify(row.push_result)],
    ))!
  }
  async updateAlert(id: number, patch: Partial<Pick<OwnerAlertRow, 'pushed_at' | 'push_result' | 'read_by' | 'meta'>>) {
    const s = setClause(ALERT, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('owner_alerts')} SET ${s.sql} WHERE id = $1`, [id, ...s.vals])
  }
  async listAlerts(q: AlertQuery) {
    const w: string[] = []
    const v: unknown[] = []
    const add = (sql: string, val: unknown) => { v.push(val); w.push(sql.replace('?', `$${v.length}`)) }
    if (q.id != null) add('id = ?', q.id)
    if (q.dedupKey) add('dedup_key = ?', q.dedupKey)
    if (q.kind) add('kind = ?', q.kind)
    if (q.phase) add('phase = ?', q.phase)
    if (q.recipient) add('? = ANY(recipients)', q.recipient)
    if (q.dueBy) { add('push_due_at <= ?', q.dueBy); w.push('pushed_at IS NULL') }
    if (q.since) add('occurred_at >= ?', q.since)
    if (q.before) add('occurred_at < ?', q.before)
    if (q.afterId != null) add('id > ?', q.afterId)
    if (q.beforeId != null) add('id < ?', q.beforeId)
    if (q.pushed != null) w.push(q.pushed ? 'pushed_at IS NOT NULL' : 'pushed_at IS NULL')
    v.push(q.limit ?? 100)
    return this.q<OwnerAlertRow>(`SELECT * FROM ${this.t('owner_alerts')} ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY id ${q.order === 'asc' ? 'ASC' : 'DESC'} LIMIT $${v.length}`, v)
  }
  async getAlertPrefs(username: string) {
    return this.one<AlertPrefsRow>(`SELECT username, urgent, day, digest FROM ${this.t('owner_alert_prefs')} WHERE username = $1`, [username])
  }
  async saveAlertPrefs(row: AlertPrefsRow) {
    await this.q(
      `INSERT INTO ${this.t('owner_alert_prefs')} (username, urgent, day, digest, updated_at) VALUES ($1,$2,$3,$4, now())
       ON CONFLICT (username) DO UPDATE SET urgent = EXCLUDED.urgent, day = EXCLUDED.day, digest = EXCLUDED.digest, updated_at = now()`,
      [row.username, row.urgent, row.day, row.digest],
    )
  }
  async upsertPushSub(row: Pick<PushSubRow, 'username' | 'endpoint' | 'keys'> & { user_agent?: string | null }) {
    await this.q(
      `INSERT INTO ${this.t('owner_push_subs')} (username, endpoint, keys, user_agent) VALUES ($1,$2,$3::jsonb,$4)
       ON CONFLICT (endpoint) DO UPDATE SET username = EXCLUDED.username, keys = EXCLUDED.keys, user_agent = EXCLUDED.user_agent, failed_at = NULL, fail_reason = NULL`,
      [row.username, row.endpoint, JSON.stringify(row.keys ?? {}), row.user_agent ?? null],
    )
  }
  async listPushSubs(usernames: string[]) {
    return this.q<PushSubRow>(`SELECT * FROM ${this.t('owner_push_subs')} WHERE username = ANY($1) AND failed_at IS NULL ORDER BY id`, [usernames])
  }
  async updatePushSub(id: number, patch: Partial<Pick<PushSubRow, 'last_used_at' | 'failed_at' | 'fail_reason'>>) {
    const s = setClause(PUSHSUB, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('owner_push_subs')} SET ${s.sql} WHERE id = $1`, [id, ...s.vals])
  }
  async deletePushSub(username: string, endpoint: string) {
    await this.q(`DELETE FROM ${this.t('owner_push_subs')} WHERE username = $1 AND endpoint = $2`, [username, endpoint])
  }
  async ciStatusBySha(shas: string[], event?: string) {
    if (!shas.length) return {}
    const rows = await this.q<{ sha: string; status: CiRunRow['status'] }>(
      `SELECT DISTINCT ON (sha) sha, status FROM ${this.t('ci_runs')} WHERE sha = ANY($1) AND (CASE WHEN $2::text IS NULL THEN event <> 'smoke' ELSE event = $2 END) ORDER BY sha, started_at DESC, run_id DESC`,
      [shas, event ?? null],
    )
    return Object.fromEntries(rows.map((r) => [r.sha, r.status]))
  }
  async insertMeetingMessage(row: Pick<MeetingMessageRow, 'meeting_id' | 'speaker' | 'kind' | 'text'> & { meta?: Json }) {
    const r = await this.one<MeetingMessageRow>(`INSERT INTO ${this.t('owner_meeting_messages')} (meeting_id, speaker, kind, text, meta) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING *`, [row.meeting_id, row.speaker, row.kind, row.text, JSON.stringify(row.meta ?? null)])
    return r!
  }
  async listMeetingMessages(meetingId: string, afterId = 0) {
    return this.q<MeetingMessageRow>(`SELECT * FROM ${this.t('owner_meeting_messages')} WHERE meeting_id = $1 AND id > $2 ORDER BY id`, [meetingId, afterId])
  }
  async updateMeetingMessage(id: number, patch: Partial<Pick<MeetingMessageRow, 'meta' | 'text'>>) {
    const s = setClause(MMSG, patch as Record<string, unknown>, 2)
    if (s.sql) await this.q(`UPDATE ${this.t('owner_meeting_messages')} SET ${s.sql} WHERE id = $1`, [id, ...s.vals])
  }
}
