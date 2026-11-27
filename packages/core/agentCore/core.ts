/**
 * AI 團隊制度層的核心。每個員工要動手一律走 act()：
 *
 *   ⓪ 動作要宣告屬不屬於五種（handler.ownerType／costs，或專案、核心分類有列）；沒宣告一律不執行
 *   ① 總開關（查不到＝關；決定人在後台親自按的 ownerOverride { by } 不看這關，by 要是決定人）
 *   ② 紅線（核心 ∪ 專案 ∪ 職位說明書）→ 拒，記一列 rejected
 *   ③ 每日上限（原子 +1）
 *   ④ 預算（花錢的動作；一定要給預估金額；預算 0 或不夠就擋、記 wishlist；真的執行前原子預留，做完多退少補）
 *   ⑤ 等級：L0／沒列 → 拒（記 rejected）
 *   ⑥ 五種授權：屬於花錢、刪資料、權限帳號、客人權益、對外公開（＋專案加的種類）的動作，
 *      就算職位說明書或等級覆寫寫成 L2／L3，也一律改成 L1（核心寫死，專案改不掉）
 *   ⑦ L1：不屬於授權種類的 → 不建待確認（not_owner_matter）；屬於的 → 建 agent_approvals、通知、等決定人
 *      L2：執行＋記錄＋通知（可撤回）｜L3：執行＋記錄
 *
 * 執行的「手」是 registerAction() 登記的 handler；act() 與 approve() 呼叫同一支 run，同意前後走的是同一條路。
 * 每個實際執行的動作記一列 agent_actions，同時寫一筆 action_logs 並回填 action_log_id。
 * 開關關著、每日上限、預算不夠是預期中的擋法，不記 agent_actions（預算的記在 wishlist）。
 *
 * 資料庫一律走注入的 Store（../store/types.ts），這裡沒有任何連線或表名。
 */
import { featureFlagOn } from '../flags'
import { tr, type Locale } from '../i18n'
import { M } from './messages'
import type { ResolvedProject } from '../project'
import type { ActionRow, ApprovalRow, Json, Store, TaskRow } from '../store/types'
import { fallbackDecision, ownerTypeDeclared, ownerTypeOf, type HandlerLookup } from '../owner/gate'
import { validateDecisionMeta, type DecisionType } from '../owner/text'
import { isDecider } from '../owner/deciders'
import { Registry, assertActionName } from './registry'
import { changedKeys, safeSummary } from '../memory/pure'
import { windowStartIso, type RecordWindow } from '../time'
import { taskSla } from './sla'
import type {
  ActContext,
  ActResult,
  ActionHandler,
  ActionLevel,
  ActionRef,
  AgentRole,
  BlockReason,
  CreateTaskInput,
  HandlerContext,
  NotifyMeta,
  TaskStatus,
} from './types'

export function toJson(v: unknown): Json {
  if (v === undefined) return null
  try {
    return JSON.parse(JSON.stringify(v)) as Json
  } catch {
    return String(v)
  }
}

export function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message
  return typeof e === 'string' ? e : JSON.stringify(e)
}

/** 某個時區的日期 YYYY-MM-DD */
export function dayIn(tz: string, d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: tz })
}

export interface RecordWorkOptions {
  /** 給稽核看的結果（數字、清單）；不要放個資 */
  result?: Record<string, unknown>
  ref?: ActionRef
  /** 掛在哪張任務底下；沒給就建一張 adhoc（做完就收） */
  taskId?: string
  /** 這場沒做成（例：排程丟例外）；記成 failed */
  failed?: boolean
  /** 高頻排程彙總：同一窗只留一列；counts 跟窗裡既有那列逐項相加，render 拿加總後的數字寫出整句 */
  aggregate?: { window: RecordWindow; counts: Record<string, number>; render: (total: Record<string, number>) => string }
}

export type RecordWorkResult =
  | { status: 'recorded'; actionId: number }
  | { status: 'aggregated'; actionId: number }
  | { status: 'skipped'; reason: BlockReason | 'error'; detail?: string }

export type DecisionResult =
  | ActResult
  | { status: 'not_found' }
  | { status: 'forbidden'; detail: string }
  | { status: 'expired'; approvalId: string }
  | { status: 'not_pending'; approvalId: string; current: string }
  | { status: 'rejected'; approvalId: string; actionId: number; taskId: string }

export type RevertResult =
  | { status: 'reverted'; actionId: number }
  | { status: 'not_found' }
  | { status: 'forbidden'; detail: string }
  | { status: 'not_revertible'; actionId: number; detail: string }
  | { status: 'failed'; actionId: number; error: string }

export interface AgentCoreOptions {
  project: ResolvedProject
  store: Store
  registry?: Registry
  /** 測試用：換時鐘 */
  now?: () => Date
  /** 決定人駁回、或同意時改了參數：通知一聲（員工記憶記一則老闆偏好用；丟錯不影響正事） */
  onOwnerDecision?: (p: { agentId: string; approvalId: string; summary: string; action: string; kind: 'rejected' | 'modified'; note?: string | null; changedKeys?: string[] }) => unknown
}

/** L1：建了待確認 */
export function approvalRequestText(roleTitle: string, shortCode: string, summary: string, ttlHours = 24, locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  const ttl = ttlHours % 24 === 0 && ttlHours >= 48 ? t('ttlDays', { n: ttlHours / 24 }) : t('ttlHours', { n: ttlHours })
  return t('approvalAsk', { role: roleTitle, code: shortCode, summary, ttl })
}

/** L2：做完告知（能撤的才附撤回那句） */
export function doneNoticeText(roleTitle: string, actionId: number, summary: string, revertible: boolean, locale: Locale = 'zh-TW'): string {
  return tr(M, locale)('doneNotice', { role: roleTitle, id: actionId, summary, revertible })
}

export function createAgentCore(opts: AgentCoreOptions) {
  const { project, store } = opts
  const t = tr(M, project.locale)
  const registry = opts.registry ?? new Registry()
  if (!opts.registry) registry.locale = project.locale
  const now = opts.now ?? (() => new Date())
  const nowIso = () => now().toISOString()
  const today = () => dayIn(project.timezone, now())
  const monthStart = () => `${today().slice(0, 7)}-01`
  const defaultTtlMs = project.approvalTtlHours * 3600_000
  const hook = async (p: Parameters<NonNullable<AgentCoreOptions['onOwnerDecision']>>[0]) => {
    try {
      await opts.onOwnerDecision?.(p)
    } catch {
      /* 記憶寫不進去不影響決定 */
    }
  }

  /** 這個員工生效的紅線：核心 ∪ 專案 ∪ 職位說明書（拿不掉） */
  const redLinesOf = (role: AgentRole) => new Set([...project.redLines, ...(role.redLines ?? [])])
  const labelOf = (action: string) => project.toolLabels[action] ?? action
  const handlerOf: HandlerLookup = (action) => registry.getAction(action)

  /** 登記動作：一定要說清楚屬不屬於五種授權（ownerType，null＝不屬於），專案或核心分類有列的除外 */
  function registerAction<I = unknown, R = unknown>(name: string, h: ActionHandler<I, R>): void {
    assertActionName(name, 'registerAction', project.locale)
    if (!ownerTypeDeclared(name, h, project)) {
      throw new Error(t('needOwnerType', { name, types: project.ownerTypes }))
    }
    registry.registerAction(name, h)
  }

  /** 花錢的動作的預估金額：一定要是 > 0 的有限數字 */
  const costOf = (v: unknown): number | null => {
    const n = Number(v)
    return v != null && Number.isFinite(n) && n > 0 ? n : null
  }

  // ─────────── 開關 ───────────

  async function isAgentEnabled(role: AgentRole): Promise<boolean> {
    return featureFlagOn(store, role.flagKey)
  }

  // ─────────── 任務 ───────────

  async function createTask(input: CreateTaskInput): Promise<{ id: string }> {
    const sla = taskSla(input.type, input.priority, project.sla)
    const dueHours = input.dueHours ?? sla.hours
    const t = await store.insertTask({
      created_by: input.createdBy,
      assignee: input.assignee,
      type: input.type,
      title: input.title.slice(0, 200),
      payload: toJson(input.payload),
      status: input.start ? 'doing' : 'todo',
      started_at: input.start ? nowIso() : null,
      ref_type: input.ref?.type ?? null,
      ref_id: input.ref?.id ?? null,
      due_at: new Date(now().getTime() + dueHours * 3600_000).toISOString(),
      priority: sla.priority,
      origin_assignee: input.assignee,
      parent_task_id: input.parentTaskId ?? null,
    })
    return { id: t.id }
  }

  async function getTask(taskId: string): Promise<TaskRow | null> {
    return store.getTask(taskId)
  }

  async function setTaskStatus(taskId: string, status: TaskStatus, result?: unknown) {
    const patch: Partial<TaskRow> = { status }
    if (status === 'doing') patch.started_at = nowIso()
    if (status === 'done' || status === 'failed' || status === 'cancelled') patch.finished_at = nowIso()
    if (result !== undefined) patch.result = toJson(result)
    await store.updateTask(taskId, patch)
  }

  const startTask = (taskId: string) => setTaskStatus(taskId, 'doing')
  const finishTask = (taskId: string, result?: unknown) => setTaskStatus(taskId, 'done', result ?? null)
  const failTask = (taskId: string, error: unknown) => setTaskStatus(taskId, 'failed', { error: errMessage(error) })
  const cancelTask = (taskId: string, reason?: string) => setTaskStatus(taskId, 'cancelled', reason ? { reason } : null)

  // ─────────── 紀錄 ───────────

  async function writeActionLog(p: { actor: string; actorRole?: string; action: string; ref?: ActionRef; detail: Record<string, unknown>; status: 'success' | 'fail' }) {
    try {
      return await store.insertActionLog({
        actor: p.actor,
        actor_role: p.actorRole ?? 'agent',
        action: p.action,
        target_type: p.ref?.type ?? 'agent_action',
        target_id: p.ref?.id ?? null,
        detail: toJson(p.detail),
        status: p.status,
      })
    } catch {
      return null
    }
  }

  async function insertAction(row: {
    task_id: string
    agent_id: string
    action: string
    level: ActionLevel
    input: unknown
    result: unknown
    status: ActionRow['status']
    approval_id?: string | null
    modified_by_owner?: boolean
    revert?: unknown
    summary?: string | null
  }): Promise<number> {
    return store.insertAction({
      task_id: row.task_id,
      agent_id: row.agent_id,
      action: row.action,
      level: row.level,
      input: toJson(row.input),
      result: toJson(row.result),
      status: row.status,
      approval_id: row.approval_id ?? null,
      modified_by_owner: !!row.modified_by_owner,
      revert: toJson(row.revert),
      summary: row.summary ? row.summary.slice(0, 300) : null,
    })
  }

  function summaryOf(handler: ActionHandler<any, any> | undefined, action: string, input: unknown, ctx?: ActContext): string {
    if (ctx?.summary) return ctx.summary
    try {
      const s = handler?.summarize?.(input)
      if (s) return s
    } catch {
      /* 摘要壞了不影響正事 */
    }
    return labelOf(action)
  }

  async function notifySafe(notify: ActContext['notify'], text: string, meta?: NotifyMeta) {
    const fn = notify ?? project.notify
    if (!fn) return
    try {
      await fn(text, meta)
    } catch {
      /* 通知失敗不影響正事 */
    }
  }

  // ─────────── 執行 ───────────

  async function execute(p: {
    role: AgentRole
    handler: ActionHandler<any, any>
    action: string
    level: ActionLevel
    input: unknown
    taskId: string
    approvalId?: string
    modifiedByOwner?: boolean
    ref?: ActionRef
    estimatedCost?: number
    /** 花錢的動作：執行前已經從預算預留的金額（做完照實際 result.cost 多退少補，失敗全退） */
    reserved?: number
    summary?: string
  }): Promise<Extract<ActResult, { status: 'done' | 'failed' }>> {
    const hctx: HandlerContext = { agentId: p.role.id, taskId: p.taskId, action: p.action, level: p.level, approvalId: p.approvalId, ref: p.ref, estimatedCost: p.estimatedCost }
    let result: unknown
    let error: string | null = null
    try {
      result = await p.handler.run(p.input, hctx)
    } catch (e) {
      error = errMessage(e)
    }
    const status = error == null ? 'done' : 'failed'
    let revertDesc: unknown = null
    if (status === 'done' && p.handler.revert) {
      try {
        revertDesc = { description: p.handler.describeRevert?.(p.input, result) ?? t('revertable', { label: labelOf(p.action) }) }
      } catch {
        revertDesc = { description: t('revertable', { label: labelOf(p.action) }) }
      }
    }
    const actionId = await insertAction({
      task_id: p.taskId,
      agent_id: p.role.id,
      action: p.action,
      level: p.level,
      input: p.input,
      result: status === 'done' ? result : { error },
      status,
      approval_id: p.approvalId ?? null,
      modified_by_owner: p.modifiedByOwner,
      revert: revertDesc,
      summary: p.summary ?? summaryOf(p.handler, p.action, p.input),
    })
    const logId = await writeActionLog({
      actor: p.role.id,
      action: p.action,
      ref: p.ref,
      detail: {
        agent_action_id: actionId,
        task_id: p.taskId,
        level: p.level,
        approval_id: p.approvalId ?? null,
        modified_by_owner: !!p.modifiedByOwner,
        input: toJson(p.input),
        ...(status === 'done' ? { result: toJson(result) } : { error }),
      },
      status: status === 'done' ? 'success' : 'fail',
    })
    if (logId != null) await store.updateAction(actionId, { action_log_id: logId })

    if (p.handler.costs && p.reserved) {
      const actual = status === 'done' ? Number((result as { cost?: unknown } | null)?.cost ?? p.reserved) : 0
      const delta = (Number.isFinite(actual) && actual >= 0 ? actual : p.reserved) - p.reserved
      if (delta !== 0) await store.addBudgetSpent(p.role.id, monthStart(), p.role.budgetMonth, delta)
    }
    return status === 'done'
      ? { status: 'done', actionId, taskId: p.taskId, result }
      : { status: 'failed', actionId, taskId: p.taskId, error: error! }
  }

  // ─────────── 生效等級 ───────────

  /**
   * 職位說明書的等級是預設；內部稽核升降過的（agent_level_overrides）優先。
   * 只覆寫說明書有列的動作（沒列＝不准做，覆寫打不開）；L0 不覆寫。查失敗用說明書的等級。
   * 注意：這是「覆寫後」的等級；五種授權在 act() 裡還會再被壓回 L1。
   */
  async function effectiveLevel(agentId: string, action: string, codeLevel: ActionLevel | undefined): Promise<ActionLevel | undefined> {
    if (!codeLevel || codeLevel === 'L0') return codeLevel
    try {
      const lv = await store.getLevelOverride(agentId, action)
      return lv === 'L1' || lv === 'L2' || lv === 'L3' ? lv : codeLevel
    } catch {
      return codeLevel
    }
  }

  async function monthBudget(role: AgentRole): Promise<{ budget: number; spent: number }> {
    const b = await store.getBudget(role.id, monthStart())
    return { budget: b ? Number(b.budget) : role.budgetMonth, spent: b ? Number(b.spent) : 0 }
  }

  async function budgetLeft(agentId: string): Promise<number> {
    const role = registry.getRole(agentId)
    if (!role) return 0
    const { budget, spent } = await monthBudget(role)
    return Math.max(0, budget - spent)
  }

  /** L1 建待確認前：種類要是授權種類；沒寫合格白話三段的補一份通用版 */
  function ownerGate(role: AgentRole, action: string, input: unknown, summary: string): { ok: true; input: unknown; type: DecisionType } | { ok: false; detail: string } {
    const obj = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
    const given = validateDecisionMeta(obj.decision as never, project.ownerTypes, project.locale)
    // 動作本身的分類優先；員工寫的 decision.type 只有在動作本身不屬於時才算
    const type = ownerTypeOf(action, obj, project, handlerOf)
    if (!type) return { ok: false, detail: t('notOwnerType', { label: labelOf(action), types: project.ownerTypes }) }
    if (given.ok) return { ok: true, input: { ...obj, decision: { ...given.meta, type } }, type }
    return { ok: true, input: { ...obj, decision: fallbackDecision(type, role.title, labelOf(action), summary, project.locale) }, type }
  }

  // ─────────── act ───────────

  async function act(agentId: string, action: string, input: unknown, ctx: ActContext = {}): Promise<ActResult> {
    const role = registry.getRole(agentId)
    if (!role) return { status: 'blocked', reason: 'unknown_agent', detail: agentId }
    const handler = registry.getAction(action)
    if (!handler) return { status: 'blocked', reason: 'unknown_action', detail: action }
    // ⓪ 沒宣告屬不屬於五種的動作不執行（直接用 registry 登記、繞過 registerAction 檢查的也擋在這裡）
    if (!ownerTypeDeclared(action, handler, project)) return { status: 'blocked', reason: 'owner_type_undeclared', detail: action }

    // ① 總開關
    if (ctx.ownerOverride && !isDecider(project.deciders, ctx.ownerOverride.by)) {
      return { status: 'blocked', reason: 'no_permission', detail: t('overrideNotDecider', { by: ctx.ownerOverride.by }) }
    }
    if (!ctx.ownerOverride && !(await isAgentEnabled(role))) return { status: 'blocked', reason: 'flag_off', detail: role.flagKey }

    const adhoc = !ctx.taskId
    const taskId =
      ctx.taskId ??
      (await createTask({ createdBy: agentId, assignee: agentId, type: 'adhoc', title: summaryOf(handler, action, input, ctx), ref: ctx.ref, start: true })).id
    if (!adhoc) await store.updateTask(taskId, { status: 'doing', started_at: nowIso() }, { ifStatus: 'todo' })

    let level = await effectiveLevel(agentId, action, role.tools[action])

    const blocked = async (reason: BlockReason, detail?: string, record?: { level: ActionLevel }): Promise<ActResult> => {
      let actionId: number | undefined
      if (record) {
        actionId = await insertAction({
          task_id: taskId, agent_id: role.id, action, level: record.level, input, result: { reason, detail: detail ?? null }, status: 'rejected',
        })
      }
      if (adhoc) await setTaskStatus(taskId, 'cancelled', { reason, detail: detail ?? null })
      return { status: 'blocked', reason, taskId, actionId, detail }
    }

    // ② 紅線
    if (redLinesOf(role).has(action)) return blocked('red_line', action, { level: level ?? 'L0' })

    // ③ 每日上限
    const cap = Object.prototype.hasOwnProperty.call(role.dailyCaps, action) ? role.dailyCaps[action] : null
    const n = await store.dailyCountTry(agentId, action, cap, today())
    if (n == null) return blocked('daily_cap', t('capDone', { n: cap }))

    // ④ 預算
    const est = costOf(ctx.estimatedCost)
    if (handler.costs) {
      if (est == null) return blocked('budget', t('needCost'))
      const { budget, spent } = await monthBudget(role)
      if (budget <= 0 || spent + est > budget) {
        await store.addBudgetWish(agentId, monthStart(), role.budgetMonth, {
          at: nowIso(),
          task_id: taskId,
          action,
          want: ctx.wish?.want ?? summaryOf(handler, action, input, ctx),
          expected: ctx.wish?.expected ?? null,
          amount: ctx.estimatedCost ?? null,
        })
        return blocked('budget', budget <= 0 ? t('budgetZero') : t('budgetOver', { budget, spent, est }))
      }
    }

    // ⑤ 等級
    if (!level || level === 'L0') return blocked('no_permission', level ? 'L0' : t('toolNotListed'), { level: 'L0' })

    // ⑥ 五種授權一律 L1（核心寫死）
    const obj = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
    if (level !== 'L1' && ownerTypeOf(action, obj, project, handlerOf)) level = 'L1'

    const summary = summaryOf(handler, action, input, ctx)

    if (level === 'L1') {
      const gated = ownerGate(role, action, input, summary)
      if (!gated.ok) return blocked('not_owner_matter', gated.detail, { level: 'L1' })
      const ttlMs = ctx.approvalTtlMs ?? defaultTtlMs
      const expiresAt = new Date(now().getTime() + ttlMs).toISOString()
      const ap = await store.insertApproval({ task_id: taskId, agent_id: agentId, action, summary, input: toJson(gated.input), expires_at: expiresAt, estimated_cost: est })
      await setTaskStatus(taskId, 'awaiting_approval')
      await notifySafe(
        ctx.notify,
        ctx.approvalMessage ? ctx.approvalMessage(ap.short_code, expiresAt) : approvalRequestText(role.title, ap.short_code, summary, Math.round(ttlMs / 3600_000), project.locale),
        { agentId, kind: 'approval' },
      )
      return { status: 'awaiting_approval', approvalId: ap.id, shortCode: ap.short_code, taskId, expiresAt, ownerType: gated.type }
    }

    let reserved: number | undefined
    if (handler.costs) {
      if (!(await store.reserveBudget(agentId, monthStart(), role.budgetMonth, est!))) return blocked('budget', t('budgetReserve', { est: est! }))
      reserved = est!
    }
    const res = await execute({ role, handler, action, level, input, taskId, ref: ctx.ref, estimatedCost: est ?? undefined, reserved, summary })
    if (adhoc) {
      if (res.status === 'done') await setTaskStatus(taskId, 'done', { action_id: res.actionId })
      else await setTaskStatus(taskId, 'failed', { action_id: res.actionId, error: res.error })
    }
    const nothing =
      res.status === 'done' &&
      !!handler.nothingHappened &&
      (() => {
        try {
          return handler.nothingHappened!(res.result)
        } catch {
          return false
        }
      })()
    if (level === 'L2' && !nothing) {
      const text =
        res.status === 'done'
          ? ctx.doneMessage
            ? ctx.doneMessage(res.actionId, res.result)
            : doneNoticeText(role.title, res.actionId, summary, !!handler.revert, project.locale)
          : t('failedNotice', { role: role.title, id: res.actionId, summary, error: res.error })
      await notifySafe(ctx.notify, text, { agentId, kind: res.status === 'done' ? 'done' : 'failed' })
    }
    return res
  }

  // ─────────── 同意／駁回／撤回 ───────────

  async function findPendingApproval(idOrCode: string): Promise<ApprovalRow | null> {
    const key = idOrCode.trim()
    if (/^[0-9a-f-]{36}$/i.test(key)) {
      const a = await store.getApproval(key)
      return a && a.status === 'pending' ? a : null
    }
    const rows = await store.findApprovalsByCode(key.toUpperCase())
    return rows.find((r) => r.status === 'pending') ?? null
  }

  async function findApprovalByCode(shortCode: string): Promise<ApprovalRow | null> {
    const rows = await store.findApprovalsByCode(shortCode.trim().toUpperCase())
    return rows.find((r) => r.status === 'pending') ?? rows[0] ?? null
  }

  /**
   * 同意：同一支 handler 執行。by 一定要是專案的決定人（核心擋，不靠畫面）。
   * editedInput 有給＝決定人改過參數（記 edited_input、modified_by_owner）。過期的不執行、標 expired。
   */
  async function approve(approvalId: string, o: { by: string; editedInput?: unknown; notify?: ActContext['notify'] }): Promise<DecisionResult> {
    if (!isDecider(project.deciders, o.by)) return { status: 'forbidden', detail: t('notDecider', { by: o.by }) }
    const ap = await store.getApproval(approvalId)
    if (!ap) return { status: 'not_found' }
    if (ap.status !== 'pending') return { status: 'not_pending', approvalId, current: ap.status }
    if (new Date(ap.expires_at).getTime() < now().getTime()) {
      await store.updateApprovalIfPending(approvalId, { status: 'expired' })
      return { status: 'expired', approvalId }
    }
    const role = registry.getRole(ap.agent_id)
    const handler = registry.getAction(ap.action)
    if (!role) return { status: 'blocked', reason: 'unknown_agent', taskId: ap.task_id, detail: ap.agent_id }
    if (!handler) return { status: 'blocked', reason: 'unknown_action', taskId: ap.task_id, detail: ap.action }
    // 同意也不能讓紅線變成可以（職位說明書後來加了紅線、或專案改了）
    if (redLinesOf(role).has(ap.action)) return { status: 'blocked', reason: 'red_line', taskId: ap.task_id, detail: ap.action }
    // 職位說明書後來拿掉這個工具（或改成 L0）：同意也不由這位員工執行
    const lv = role.tools[ap.action]
    if (!lv || lv === 'L0') return { status: 'blocked', reason: 'no_permission', taskId: ap.task_id, detail: lv ? 'L0' : t('toolNotListed') }

    // 花錢的：同意那一刻照送出時的預估金額預留，預算不夠就不執行（待確認留著，補了預算可以再按）
    const est = costOf(ap.estimated_cost)
    let reserved: number | undefined
    if (handler.costs) {
      if (est == null) return { status: 'blocked', reason: 'budget', taskId: ap.task_id, detail: t('needCostApproval') }
      if (!(await store.reserveBudget(role.id, monthStart(), role.budgetMonth, est))) {
        const { budget, spent } = await monthBudget(role)
        return { status: 'blocked', reason: 'budget', taskId: ap.task_id, detail: t('budgetOverApproval', { budget, spent, est }) }
      }
      reserved = est
    }

    const modified = o.editedInput !== undefined
    const locked = await store.updateApprovalIfPending(approvalId, {
      status: 'approved',
      decided_by: o.by,
      decided_at: nowIso(),
      edited_input: modified ? toJson(o.editedInput) : null,
    })
    if (!locked) {
      if (reserved) await store.addBudgetSpent(role.id, monthStart(), role.budgetMonth, -reserved)
      const cur = await store.getApproval(approvalId)
      return { status: 'not_pending', approvalId, current: cur?.status ?? 'unknown' }
    }

    // 同意已經寫了：之後執行或寫紀錄任何一步丟例外，都不能留一筆「approved 但沒有執行紀錄」的待確認（補 failed 紀錄、任務標 failed）
    let res: Extract<ActResult, { status: 'done' | 'failed' }> | undefined
    try {
      const task = await store.getTask(ap.task_id)
      const ref: ActionRef | undefined = task?.ref_type && task?.ref_id ? { type: task.ref_type, id: task.ref_id } : undefined
      res = await execute({
        role, handler, action: ap.action, level: 'L1', input: modified ? o.editedInput : ap.input,
        taskId: ap.task_id, approvalId, modifiedByOwner: modified, ref, summary: ap.summary, estimatedCost: est ?? undefined, reserved,
      })
      await store.updateApproval(approvalId, { action_id: res.actionId })
      if (modified) await hook({ agentId: ap.agent_id, approvalId, summary: ap.summary, action: ap.action, kind: 'modified', changedKeys: changedKeys(ap.input, o.editedInput).filter((k) => k !== 'decision') })
      if (task?.status === 'awaiting_approval' && (await store.countPendingApprovals(ap.task_id, approvalId)) === 0) {
        if (res.status === 'done') await setTaskStatus(ap.task_id, 'done', { action_id: res.actionId, summary: t('taskApproved', { summary: ap.summary }).slice(0, 300) })
        else await setTaskStatus(ap.task_id, 'failed', { action_id: res.actionId, error: res.error })
      }
    } catch (e) {
      const why = t('approveCrash', { error: errMessage(e) }).slice(0, 500)
      // 補不起來（資料庫整個掛了）就交給 reconcileApprovals 巡查補
      const fixed = await settleApproved({ ...ap, status: 'approved', decided_at: nowIso() }, why).catch(() => null)
      if (res?.status === 'done') {
        // 動作已經做了，只是後面的紀錄出錯：照實回做完
      } else {
        res = { status: 'failed', actionId: fixed?.actionId ?? res?.actionId ?? 0, taskId: ap.task_id, error: why }
      }
    }
    await notifySafe(
      o.notify,
      res.status === 'done' ? t('approvedNotice', { code: ap.short_code, role: role.title, summary: ap.summary, id: res.actionId }) : t('approveFailedNotice', { code: ap.short_code, role: role.title, error: res.error }),
      { agentId: ap.agent_id, kind: res.status === 'done' ? 'approved' : 'approve_failed' },
    )
    return res
  }

  /**
   * 一筆「已同意但 action_id 是空的」待確認收尾：已經有執行紀錄（approval_id 對得上）就回填；沒有就補一列 failed，
   * 任務還在等決定人的照結果標 done／failed。回補上的那列。
   */
  async function settleApproved(ap: ApprovalRow, why: string): Promise<{ actionId: number; status: ActionRow['status']; found: boolean }> {
    const mine = (await store.listActions({ taskId: ap.task_id, limit: 500 })).filter((a) => a.approval_id === ap.id)
    const prior = mine.find((a) => a.action === ap.action) ?? null
    let actionId: number
    let status: ActionRow['status']
    if (prior) {
      actionId = prior.id
      status = prior.status
    } else {
      actionId = await insertAction({
        task_id: ap.task_id, agent_id: ap.agent_id, action: ap.action, level: 'L1', input: ap.edited_input ?? ap.input,
        result: { error: why }, status: 'failed', approval_id: ap.id, summary: ap.summary,
      })
      status = 'failed'
    }
    await store.updateApproval(ap.id, { action_id: actionId })
    const task = await store.getTask(ap.task_id)
    if (task?.status === 'awaiting_approval' && (await store.countPendingApprovals(ap.task_id, ap.id)) === 0) {
      if (status === 'done') await setTaskStatus(ap.task_id, 'done', { action_id: actionId, summary: t('taskApproved', { summary: ap.summary }).slice(0, 300) })
      else await setTaskStatus(ap.task_id, 'failed', { action_id: actionId, error: why, approval_unsettled: true })
    }
    return { actionId, status, found: !!prior }
  }

  /**
   * 巡查（收件匣 sweep 叫）：同意超過 staleMs（預設 15 分鐘）還沒有執行紀錄的待確認——同意後程式當掉、或寫紀錄時出錯。
   * 有執行紀錄就回填；沒有就補一列 failed、任務標 failed。回補過的那幾列（給呼叫的人通報老闆）。
   */
  async function reconcileApprovals(opts: { staleMs?: number; limit?: number } = {}): Promise<{ approval: ApprovalRow; actionId: number; status: ActionRow['status']; found: boolean }[]> {
    const before = new Date(now().getTime() - (opts.staleMs ?? 15 * 60_000)).toISOString()
    const out: { approval: ApprovalRow; actionId: number; status: ActionRow['status']; found: boolean }[] = []
    for (const ap of await store.listApprovedWithoutAction(before, opts.limit ?? 50)) {
      try {
        out.push({ approval: ap, ...(await settleApproved(ap, t('approveStale', { at: ap.decided_at ?? '' }))) })
      } catch {
        // 這一筆補不了，下一場再試
      }
    }
    return out
  }

  async function reject(approvalId: string, o: { by: string; reason?: string; notify?: ActContext['notify'] }): Promise<DecisionResult> {
    if (!isDecider(project.deciders, o.by)) return { status: 'forbidden', detail: t('notDecider', { by: o.by }) }
    const ap = await store.getApproval(approvalId)
    if (!ap) return { status: 'not_found' }
    if (ap.status !== 'pending') return { status: 'not_pending', approvalId, current: ap.status }
    const locked = await store.updateApprovalIfPending(approvalId, { status: 'rejected', decided_by: o.by, decided_at: nowIso(), decision_note: o.reason ?? null })
    if (!locked) return { status: 'not_pending', approvalId, current: 'decided' }
    const actionId = await insertAction({
      task_id: ap.task_id, agent_id: ap.agent_id, action: ap.action, level: 'L1', input: ap.input,
      result: { reason: 'rejected_by_owner', by: o.by, note: o.reason ?? null }, status: 'rejected', approval_id: approvalId,
    })
    await store.updateApproval(approvalId, { action_id: actionId })
    await hook({ agentId: ap.agent_id, approvalId, summary: ap.summary, action: ap.action, kind: 'rejected', note: o.reason ?? null })
    const task = await store.getTask(ap.task_id)
    if (task?.status === 'awaiting_approval' && (await store.countPendingApprovals(ap.task_id, approvalId)) === 0) {
      await setTaskStatus(ap.task_id, 'cancelled', {
        reason: 'rejected_by_owner', approval_id: approvalId, note: o.reason ?? null,
        summary: t('taskRejected', { summary: ap.summary, reason: o.reason }).slice(0, 300),
      })
    }
    const role = registry.getRole(ap.agent_id)
    await notifySafe(o.notify, t('rejectedNotice', { code: ap.short_code, role: role?.title ?? ap.agent_id, summary: ap.summary, reason: o.reason }), { agentId: ap.agent_id, kind: 'rejected' })
    return { status: 'rejected', approvalId, actionId, taskId: ap.task_id }
  }

  /**
   * 撤回做過的動作（L2「做完告知、可撤回」）。只有決定人能撤；先把這列從 done 搶成 reverted 再跑 revert，
   * 兩邊同時撤只有一邊會跑；revert 失敗就改回 done。
   */
  async function revert(actionId: number, by: string): Promise<RevertResult> {
    if (!isDecider(project.deciders, by)) return { status: 'forbidden', detail: t('notDecider', { by }) }
    const a = await store.getAction(actionId)
    if (!a) return { status: 'not_found' }
    if (a.status !== 'done') return { status: 'not_revertible', actionId, detail: t('statusIs', { status: a.status }) }
    const handler = registry.getAction(a.action)
    if (!handler) return { status: 'not_revertible', actionId, detail: t('noHandler') }
    if (!handler.revert) return { status: 'not_revertible', actionId, detail: t('noRevert') }
    const claimed = await store.updateActionIfStatus(actionId, 'done', { status: 'reverted', reverted_at: nowIso(), reverted_by: by })
    if (!claimed) return { status: 'not_revertible', actionId, detail: t('alreadyReverted') }
    const task = await store.getTask(a.task_id)
    const ref: ActionRef | undefined = task?.ref_type && task?.ref_id ? { type: task.ref_type, id: task.ref_id } : undefined
    const hctx: HandlerContext = { agentId: a.agent_id, taskId: a.task_id, action: a.action, level: a.level, approvalId: a.approval_id ?? undefined, ref }
    try {
      const r = await handler.revert(a.input, a.result, hctx)
      const prev = a.revert && typeof a.revert === 'object' && !Array.isArray(a.revert) ? a.revert : {}
      await store.updateAction(actionId, { revert: toJson({ ...prev, result: toJson(r) }) })
      await writeActionLog({ actor: a.agent_id, action: `revert:${a.action}`, ref, detail: { agent_action_id: actionId, task_id: a.task_id, by, result: toJson(r) }, status: 'success' })
      return { status: 'reverted', actionId }
    } catch (e) {
      const msg = errMessage(e)
      await store.updateActionIfStatus(actionId, 'reverted', { status: 'done', reverted_at: null, reverted_by: null })
      await writeActionLog({ actor: a.agent_id, action: `revert:${a.action}`, ref, detail: { agent_action_id: actionId, task_id: a.task_id, by, error: msg }, status: 'fail' })
      return { status: 'failed', actionId, error: msg }
    }
  }

  /**
   * 過期還沒決定的標 expired。收件匣管的任務（inbox_at 有值）交給 approvalExpiredAssignee（預設營運長）重送；其他收成 cancelled。
   */
  async function expireStaleApprovals(): Promise<number> {
    const rows = await store.expirePendingApprovals(nowIso())
    for (const row of rows) {
      if ((await store.countPendingApprovals(row.task_id, row.id)) > 0) continue
      const task = await store.getTask(row.task_id)
      if (!task || task.status !== 'awaiting_approval') continue
      if (task.inbox_at) {
        const to = project.approvalExpiredAssignee
        await store.updateTask(
          row.task_id,
          {
            status: 'todo',
            assignee: to,
            due_at: new Date(now().getTime() + 24 * 3600_000).toISOString(),
            escalations: [...(task.escalations ?? []), { at: nowIso(), from: task.assignee, to, reason: 'approval_expired', approval: row.short_code }],
            payload: toJson({
              ...((task.payload as Record<string, unknown>) ?? {}),
              takeover: { reason: 'approval_expired', from: task.assignee, approval: { agent_id: row.agent_id, action: row.action, input: row.input, summary: row.summary, short_code: row.short_code } },
            }),
          },
          { ifStatus: 'awaiting_approval' },
        )
        continue
      }
      await store.updateTask(row.task_id, { status: 'cancelled', finished_at: nowIso(), result: { reason: 'approval_expired', approval_id: row.id } }, { ifStatus: 'awaiting_approval' })
    }
    return rows.length
  }

  /**
   * 決定人同意過的「後續動作」（escalate_to_owner 的 followup）：照那份參數執行一次（level L1、帶 approval_id）。
   * 紅線永遠不執行；職位說明書沒列的動作也不執行。
   */
  async function executeOwnerApproved(p: { agentId: string; action: string; input: unknown; taskId: string; approvalId?: string; ref?: ActionRef; estimatedCost?: number }) {
    const role = registry.getRole(p.agentId)
    if (!role) return { status: 'blocked' as const, reason: 'unknown_agent' as BlockReason, detail: p.agentId }
    const handler = registry.getAction(p.action)
    if (!handler) return { status: 'blocked' as const, reason: 'unknown_action' as BlockReason, detail: p.action }
    if (redLinesOf(role).has(p.action)) return { status: 'blocked' as const, reason: 'red_line' as BlockReason, detail: p.action }
    if (!ownerTypeDeclared(p.action, handler, project)) return { status: 'blocked' as const, reason: 'owner_type_undeclared' as BlockReason, detail: p.action }
    const lv = role.tools[p.action]
    if (!lv || lv === 'L0') return { status: 'blocked' as const, reason: 'no_permission' as BlockReason, detail: lv ? 'L0' : t('toolNotListed') }
    // 花錢的後續動作一樣要預留預算（預算 0 照擋；決定人要放寬就先 grant_budget）
    let reserved: number | undefined
    const est = costOf(p.estimatedCost)
    if (handler.costs) {
      if (est == null) return { status: 'blocked' as const, reason: 'budget' as BlockReason, detail: t('needCostFollow') }
      if (!(await store.reserveBudget(role.id, monthStart(), role.budgetMonth, est))) return { status: 'blocked' as const, reason: 'budget' as BlockReason, detail: t('budgetReserve', { est }) }
      reserved = est
    }
    return execute({ role, handler, action: p.action, level: 'L1', input: p.input, taskId: p.taskId, approvalId: p.approvalId, ref: p.ref, estimatedCost: est ?? undefined, reserved })
  }

  // ─────────── 記錄已經做完的例行工作（recordWork） ───────────

  /**
   * 記一筆「員工已經做完的例行工作」：舊排程、webhook、對話裡交辦的事做完沒經過 act()，虛擬辦公室就看不到他在動。
   * 這支是 act() 的薄版：**不執行任何東西**，只記錄——總開關關著不記、紅線或說明書沒列的不記、每日上限照樣計數，
   * 寫 agent_actions（一句人看得懂的中文）＋ action_logs。不通知、不花預算、不建待確認。
   * summary 一律先去個資（scrubPii），換完還像個資就整句換成「（內容含個資，已省略）」。
   * 高頻的用 aggregate：同一個窗（專案時區的整點／六小時／一天）只留一列，數字逐項相加、整句用 render 重寫；兩場同時進同一窗由唯一索引擋下後到的、改成併進去。
   * **絕不丟例外**：記錄失敗不能讓原本的排程跟著失敗。
   */
  async function recordWork(agentId: string, action: string, summary: string, o: RecordWorkOptions = {}): Promise<RecordWorkResult> {
    try {
      return await recordWorkInner(agentId, action, summary, o, true)
    } catch (e) {
      return { status: 'skipped', reason: 'error', detail: errMessage(e) }
    }
  }

  const clean = (t: string) => safeSummary(t).text.slice(0, 300)

  async function mergeIntoWindow(prevId: number, agg: NonNullable<RecordWorkOptions['aggregate']>, extra: Record<string, unknown> | undefined): Promise<RecordWorkResult> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const prev = await store.getAction(prevId)
      if (!prev) throw new Error(t('aggregateMissing'))
      const prevResult = (prev.result ?? {}) as { counts?: Record<string, number>; runs?: number }
      const prevRuns = prevResult.runs == null ? null : Number(prevResult.runs)
      const total: Record<string, number> = { ...(prevResult.counts ?? {}) }
      for (const [k, v] of Object.entries(agg.counts)) total[k] = (Number(total[k]) || 0) + (Number(v) || 0)
      const text = clean(agg.render(total))
      const result = toJson({ ...(extra ?? {}), counts: total, runs: (prevRuns ?? 1) + 1 })
      if (!(await store.updateActionIfRuns(prev.id, { summary: text, result }, prevRuns))) {
        await new Promise((r) => setTimeout(r, 20 + Math.random() * 60))
        continue
      }
      if (prev.action_log_id) await store.updateActionLogDetail(prev.action_log_id, toJson({ agent_action_id: prev.id, recorded: true, summary: text, result }))
      return { status: 'aggregated', actionId: prev.id }
    }
    return { status: 'skipped', reason: 'error', detail: t('aggregateRace') }
  }

  async function recordWorkInner(agentId: string, action: string, summary: string, o: RecordWorkOptions, retryOnRace: boolean): Promise<RecordWorkResult> {
    const role = registry.getRole(agentId)
    if (!role) return { status: 'skipped', reason: 'unknown_agent', detail: agentId }
    if (redLinesOf(role).has(action)) return { status: 'skipped', reason: 'red_line', detail: action }
    const level = role.tools[action]
    if (!level || level === 'L0') return { status: 'skipped', reason: 'no_permission', detail: action }
    if (!(await isAgentEnabled(role))) return { status: 'skipped', reason: 'flag_off', detail: role.flagKey }

    const agg = o.aggregate
    const input: Record<string, unknown> = { recorded: true }
    if (agg) {
      const since = windowStartIso(project.timezone, agg.window, now().getTime())
      input.aggregate = agg.window
      input.window_start = since
      const prev = await store.findWindowAction(agentId, action, agg.window, since)
      if (prev) return mergeIntoWindow(prev.id, agg, o.result)
    }
    const cap = Object.prototype.hasOwnProperty.call(role.dailyCaps, action) ? role.dailyCaps[action] : null
    const n = await store.dailyCountTry(agentId, action, cap, today())
    if (n == null) return { status: 'skipped', reason: 'daily_cap', detail: t('capRecorded', { n: cap }) }

    const text = clean(agg ? agg.render(agg.counts) : summary) || clean(summary)
    const result = agg ? { ...(o.result ?? {}), counts: agg.counts, runs: 1 } : (o.result ?? null)
    const adhoc = !o.taskId
    const taskId = o.taskId ?? (await createTask({ createdBy: agentId, assignee: agentId, type: 'adhoc', title: text.slice(0, 200), ref: o.ref, start: true })).id
    const status = o.failed ? 'failed' : 'done'
    let actionId: number
    try {
      actionId = await insertAction({ task_id: taskId, agent_id: agentId, action, level, input, result, status, summary: text })
    } catch (e) {
      if (agg && retryOnRace && /duplicate key|23505/.test(errMessage(e))) {
        if (adhoc) await store.deleteTask(taskId)
        return recordWorkInner(agentId, action, summary, o, false)
      }
      throw e
    }
    const logId = await writeActionLog({ actor: agentId, action, ref: o.ref, detail: { agent_action_id: actionId, task_id: taskId, level, recorded: true, summary: text, result: toJson(result) }, status: o.failed ? 'fail' : 'success' })
    if (logId != null) await store.updateAction(actionId, { action_log_id: logId })
    if (adhoc) await setTaskStatus(taskId, status, { action_id: actionId })
    return { status: 'recorded', actionId }
  }

  return {
    project,
    store,
    registry,
    /** 核心的時鐘：模組裡其他地方要「現在」一律用這個，測試注入的時間才會一致 */
    now,
    defineRole: (r: AgentRole) => registry.defineRole(r),
    getRole: (id: string) => registry.getRole(id),
    allRoles: () => registry.allRoles(),
    registerAction,
    act,
    recordWork,
    approve,
    reject,
    revert,
    findPendingApproval,
    findApprovalByCode,
    expireStaleApprovals,
    executeOwnerApproved,
    reconcileApprovals,
    createTask,
    getTask,
    startTask,
    finishTask,
    failTask,
    cancelTask,
    isAgentEnabled,
    effectiveLevel,
    budgetLeft,
    redLinesOf,
  }
}

export type AgentCore = ReturnType<typeof createAgentCore>
