/**
 * 收件匣（閉環團隊）：發現 → 派工 → 執行 → 回饋，每一張任務一定有出路。
 *
 *   const inbox = createInbox({ core, runner, guard, context, checker })
 *   registerInboxActions(core, inbox)            // escalate_to_owner、request_tool、delegate_task…（每個員工都有）
 *   await inbox.sweep(); await inbox.runInbox()   // 排程每 15 分鐘一場（專案自己排）
 *
 * 每一場：撈 todo 的任務（緊急先、期限近先），員工總開關關著的先跳過（逾期後營運長接手），其餘樂觀鎖搶成 doing → 交給處理器：
 *   ① 規則型處理器（registerHandler，照「員工:類型」或「*:類型」）② 沒有規則的 → AI 規劃器（planner.ts，注入的 AiRunner）
 * 每一步都走 act()（開關、紅線、上限、預算、等級、紀錄照舊）。出路見 types.ts StepOutcome。被擋的也有出路：
 *   紅線／L0 → 送決定人｜沒登記的動作 → 缺工具找技術長｜錯誤訊息「需要老闆：」開頭 → 送決定人｜預算不夠 → 記願望清單｜
 *   不屬於授權種類的 → 派給做得到的同事，沒人做得到就請技術長補工具（不寫「需要人工處理」）。
 *
 * 巡查（sweep）：待確認過期 → 營運長重送；看不見或不屬於五種的待確認收掉改走團隊；失敗、逾期 → 營運長；營運長自己也不行 → 送決定人；
 *   沒有能按同意執行的後續動作（只是「請老闆決定」）→ 任務結束成 failed（result.needs_owner）＋老闆通報（InboxOptions.alerts），不當做完；
 *   補工具回來 → 原員工；本機開發寫好上線 → 結案；子任務都結束 → 帶結果回原員工。
 */
import type { AgentCore } from '../agentCore/core'
import { errMessage, toJson } from '../agentCore/core'
import { taskSla } from '../agentCore/sla'
import type { AgentRole } from '../agentCore/types'
import { featureFlagOn } from '../flags'
import { escalationRoute } from '../owner/gate'
import { fromApprovalRow } from '../owner'
import { reviseMessage, validateDecisionMeta, type DecisionMeta } from '../owner/text'
import type { ApprovalRow, DevState, Json, TaskRow } from '../store/types'
import { devStateOf } from '../store/memory'
import { tr } from '../i18n'
import type { AiGuard } from './aiGuard'
import { M } from './messages'
import { planTask } from './planner'
import { ToolSpecs } from './toolSpecs'
import type { AiRunner, ContextProvider, Escalation, Handler, HandlerCtx, InboxTask, Notify, OutputChecker, OutputCheckResult, Plan, StepOutcome } from './types'

export const MAX_FAILS = 3
export const ESCALATE_TTL_MS = 3 * 86_400_000
export const OWNER_PREFIX = '需要老闆：'
/** 英文版的「需要老闆：」（兩種都認） */
export const OWNER_PREFIX_EN = 'Needs owner: '
const ownerPrefixOf = (s: string): string | null => [OWNER_PREFIX, OWNER_PREFIX_EN, 'Needs owner:'].find((p) => s.startsWith(p)) ?? null
export const LOCAL_DEV_FLAG = 'ai_local_dev'
export const LOCAL_DEV_MAX_FAILS = 2
/** 本機開發會處理的任務類型（其他類型照樣能排，只要 payload 帶 dev） */
export const LOCAL_DEV_TYPES = ['build_tool', 'ci_fix'] as const

export interface InboxOptions {
  core: AgentCore
  /** AI 規劃器（任何一家，照難度挑模型）；沒給＝只跑規則型處理器 */
  runner?: AiRunner
  guard?: AiGuard
  /** 規劃上下文（員工記憶＋決定紀錄）與做完補記憶 */
  context?: ContextProvider
  /** 產出送出前的檢查（K2-5 checkOutput） */
  checker?: OutputChecker
  notify?: Notify
  /** 角色代號：營運長（接手逾期與失敗）、技術長（補工具）。預設 coo／cto */
  ids?: { coo?: string; cto?: string }
  /** 對話框交辦（payload.from_chat）的任務不准派給這些人（例：技術部，開發走正式流程） */
  noDelegateFromChat?: string[]
  /** 工具有了沒（補工具回來的判斷）。預設：程式碼有 registerAction、那位員工的職位說明書有列 */
  toolExists?: (p: { tool: string; forAgent: string; kind: 'view' | 'code' }) => Promise<boolean>
  /** 唯讀 view 一支 SQL 就能解的，讓專案自己建（建好回 true）；沒給＝一律排本機開發 */
  buildView?: (p: { tool: string; need: string; forAgent: string; task: InboxTask }) => Promise<boolean>
  /** CI 那條分支轉綠了沒（ci_fix 處理器用）；沒給＝照 ci_runs 由 ci-report 結案 */
  ciGreen?: (branch: string) => Promise<boolean>
  /** 排程恢復了沒（duty_job_alert 處理器用）；回 ok／failing／unknown */
  dutyHealth?: (job: string) => Promise<'ok' | 'failing' | 'unknown'>
  /** 老闆通報（createOwnerAlerts 的 raise）：要老闆處理的任務（needs_owner）寫一則通報；沒給＝只留在任務上（決定人的任務清單看得到） */
  alerts?: { raise(i: { kind: string; key: string; title: string; body?: string; meta?: Record<string, unknown> }): Promise<unknown> }
  now?: () => Date
}

export function createInbox(o: InboxOptions) {
  const core = o.core
  const store = core.store
  const project = core.project
  const msg = tr(M, project.locale)
  const specs = new ToolSpecs(project.locale)
  const handlers = new Map<string, Handler>()
  const COO = o.ids?.coo ?? 'coo'
  const CTO = o.ids?.cto ?? 'cto'
  const now = o.now ?? (() => new Date())
  const nowIso = () => now().toISOString()
  const label = (a: string) => project.toolLabels[a] ?? a

  // ─────────── 任務小工具 ───────────

  async function loadTask(id: string): Promise<InboxTask | null> {
    return (await store.getTask(id)) as InboxTask | null
  }

  async function patchTask(task: Pick<InboxTask, 'id' | 'escalations'>, patch: Partial<TaskRow>, esc?: Omit<Escalation, 'at'>, guard?: { ifStatus?: TaskRow['status'] }): Promise<boolean> {
    const escalations = esc ? [...((task.escalations as Escalation[]) ?? []), { at: nowIso(), ...esc }] : undefined
    return store.updateTask(task.id, { ...patch, ...(escalations ? { escalations } : {}) }, guard)
  }

  /** 交給某個員工（回 todo、重新算期限、記一筆升級紀錄） */
  async function handTo(task: InboxTask, to: string, reason: string, extraPayload?: Record<string, unknown>, note?: string) {
    const sla = taskSla(task.type, task.priority === 'urgent' ? 'urgent' : undefined, project.sla)
    await patchTask(
      task,
      {
        status: 'todo', assignee: to, blocked_on: null, finished_at: null,
        due_at: new Date(now().getTime() + sla.hours * 3600_000).toISOString(),
        ...(extraPayload ? { payload: toJson({ ...(task.payload ?? {}), ...extraPayload }) } : {}),
      },
      { from: task.assignee, to, reason, ...(note ? { note } : {}) },
    )
  }

  const shorten = (v: unknown, n = 2000): unknown => {
    try {
      const s = JSON.stringify(v)
      return s && s.length > n ? { truncated: s.slice(0, n) } : v
    } catch {
      return String(v)
    }
  }

  async function toolExists(p: { tool: string; forAgent: string; kind: 'view' | 'code' }): Promise<boolean> {
    if (o.toolExists) return o.toolExists(p)
    if (p.kind === 'view') return false
    const role = core.getRole(p.forAgent)
    return !!core.registry.getAction(p.tool) && !!role?.tools[p.tool] && role.tools[p.tool] !== 'L0'
  }

  async function checkOutput(c: { text: string; kind?: string; agentId: string; taskId?: string; action?: string }): Promise<OutputCheckResult> {
    if (!o.checker) return { ok: true, problems: [] }
    try {
      return await o.checker.check(c)
    } catch (e) {
      return { ok: false, problems: [msg('checkerError', { e: errMessage(e) })] }
    }
  }

  // ─────────── 本機開發佇列 ───────────

  function localDevGaveUp(task: Pick<InboxTask, 'payload'>): boolean {
    const d = devStateOf(task.payload as Json)
    return !!d && (d.state === 'failed' || Number(d.fails ?? 0) >= LOCAL_DEV_MAX_FAILS)
  }

  /** 排進本機開發（finalize 的 waiting_dev 用）：status doing、blocked_on dev、payload.dev queued */
  async function queueLocalDev(task: InboxTask, note?: string) {
    const prev = devStateOf(task.payload as Json)
    const p = (task.payload ?? {}) as Record<string, unknown>
    const dev: DevState = { ...(prev ?? {}), state: 'queued', queued_at: nowIso(), fails: Number(prev?.fails ?? 0) }
    await patchTask(
      task,
      { status: 'doing', blocked_on: 'dev', last_error: null, payload: toJson({ ...p, ...(task.type === 'build_tool' ? { kind: 'code', ...(p.kind && p.kind !== 'code' ? { kind_from: p.kind } : {}) } : {}), dev }) },
      { from: CTO, to: 'dev', reason: 'local_dev', note: note ?? msg('localDevQueued', { tool: String(p.tool ?? task.title).slice(0, 60) }) },
    )
  }

  async function localDevOn(): Promise<boolean> {
    return featureFlagOn(store, LOCAL_DEV_FLAG)
  }

  /** 本機開發的那幾張：committed 而且上線了 → 結案；failed → 結案成補不了（原任務改做法）；其他不動 */
  async function sweepLocalDev(): Promise<{ live: string[]; gaveUp: string[] }> {
    const rep = { live: [] as string[], gaveUp: [] as string[] }
    const rows = (await store.listTasks({ status: ['doing'], blockedOn: 'dev', payloadHas: 'dev', limit: 50 })) as InboxTask[]
    for (const t of rows) {
      const d = devStateOf(t.payload as Json)!
      const p = (t.payload ?? {}) as { tool?: string; for_agent?: string }
      const tool = String(p.tool ?? '')
      const who = core.getRole(String(p.for_agent ?? ''))?.title ?? p.for_agent ?? ''
      if (d.state === 'committed' && t.type === 'build_tool') {
        if (!(await toolExists({ tool, forAgent: String(p.for_agent ?? ''), kind: 'code' }))) continue // 還沒推版上線：安靜等
        const ok = await store.updateTask(
          t.id,
          {
            status: 'done', blocked_on: null, finished_at: nowIso(), last_error: null,
            payload: toJson({ ...(t.payload ?? {}), dev: { ...d, live_at: nowIso() } }),
            result: toJson({ summary: msg('localDevLive', { tool, who: String(who) }), result: { tool, kind: 'code', ready: true, commit: d.commit ?? null } }),
          },
          { ifStatus: 'doing' },
        )
        if (ok) rep.live.push(t.id)
        continue
      }
      if (d.state === 'failed') {
        const reason = String(d.error ?? msg('unknown')).slice(0, 200)
        const n = Number(d.fails ?? LOCAL_DEV_MAX_FAILS)
        const ok = await store.updateTask(
          t.id,
          t.type === 'build_tool'
            ? { status: 'cancelled', blocked_on: null, finished_at: nowIso(), result: toJson({ reason: 'tool_unavailable', summary: msg('localDevGaveUpTool', { tool, n, reason, who: String(who) }) }) }
            : { status: 'failed', blocked_on: null, finished_at: nowIso(), last_error: msg('localDevGaveUpErr', { n, reason }), result: toJson({ error: msg('localDevGaveUpResult', { reason }) }) },
          { ifStatus: 'doing' },
        )
        if (ok) rep.gaveUp.push(t.id)
      }
    }
    return rep
  }

  // ─────────── 處理器脈絡 ───────────

  function makeCtx(role: AgentRole, task: InboxTask, notify = o.notify): HandlerCtx {
    const ref = task.ref_type && task.ref_id ? { type: task.ref_type, id: task.ref_id } : undefined
    const fromChat = !!(task.payload as { from_chat?: unknown } | null)?.from_chat
    // 團隊做不了、又沒有能按同意執行的後續動作：交給老闆（任務結束成 failed＋通報），不算做完
    const needOwner = (why: string): StepOutcome => ({ kind: 'needs_owner', summary: msg('needOwner', { why }).slice(0, 1500) })

    const runAct: HandlerCtx['runAct'] = async (action, input, summary, opts) => {
      const r = await core.act(role.id, action, input, { taskId: task.id, ref, notify, ...(summary ? { summary } : {}), ...(opts ?? {}) })
      if (r.status === 'done') {
        if (action === 'request_tool') return { kind: 'blocked_cto', ctoTaskId: String((r.result as { ctoTaskId?: string })?.ctoTaskId ?? ''), summary: summary ?? msg('toolRequested') }
        if (action === 'reassign_task') return { kind: 'handed', to: String((r.result as { to?: string })?.to ?? ''), summary: summary ?? msg('cooReassigned') }
        const rs = (r.result as { summary?: unknown } | null)?.summary
        return { kind: 'done', summary: summary ?? (typeof rs === 'string' ? rs : action), actionId: r.actionId, result: r.result }
      }
      if (r.status === 'awaiting_approval') return { kind: 'awaiting', shortCode: r.shortCode, summary: msg('awaitingWith', { code: r.shortCode, s: summary ?? action }) }
      if (r.status === 'failed') {
        const pre = ownerPrefixOf(r.error)
        if (pre) return escalate(msg('ownerPrefixEsc', { role: role.title, s: summary ?? action, rest: r.error.slice(pre.length) }), 'other')
        return { kind: 'failed', error: r.error }
      }
      switch (r.reason) {
        case 'red_line':
          return escalate(msg('redLineEsc', { role: role.title, task: task.title, label: label(action), s: summary ?? '' }), 'red_line')
        case 'no_permission':
          if (role.tools[action] === 'L0') return escalate(msg('l0Esc', { role: role.title, task: task.title, label: label(action), s: summary ?? JSON.stringify(input).slice(0, 200) }), 'L0', { action, input })
          return { kind: 'failed', error: msg('notInJob', { action }) }
        case 'unknown_action':
          return runAct('request_tool', { tool: action, need: msg('unknownActionNeed', { task: task.title, action, s: summary ?? '' }), kind: 'code' }, msg('toolMissingSum', { tool: action }))
        case 'not_owner_matter':
          return reroute(action, input, summary ?? msg('wantsTo', { role: role.title, label: label(action) }))
        case 'budget':
          return { kind: 'done', summary: msg('budgetWish', { s: summary ?? action }), result: { wishlisted: true, detail: r.detail } }
        case 'daily_cap':
        case 'flag_off':
          return { kind: 'retry', error: msg('blocked', { action, reason: r.reason, detail: r.detail }) }
        default:
          return { kind: 'failed', error: msg('blocked', { action, reason: r.reason }) }
      }
    }

    /** 不屬於老闆、自己又做不到的：派給上班中、說明書有這個動作（L2／L3）的同事；沒人會就請技術長補工具 */
    const reroute = async (action: string, input: Record<string, unknown>, why: string): Promise<StepOutcome> => {
      for (const r of core.allRoles()) {
        if (r.id === role.id || core.redLinesOf(r).has(action)) continue
        const lv = await core.effectiveLevel(r.id, action, r.tools[action])
        if (lv !== 'L2' && lv !== 'L3') continue
        if (!(await core.isAgentEnabled(r))) continue
        if (fromChat && o.noDelegateFromChat?.includes(r.id)) continue
        return exec({ plan: 'delegate', to: r.id, title: msg('rerouteTitle', { label: label(action), task: task.title }).slice(0, 120), detail: msg('rerouteDetail', { why, json: JSON.stringify(input).slice(0, 600) }) })
      }
      if (fromChat) return needOwner(why)
      return runAct('request_tool', { tool: `${action}_auto`, need: msg('rerouteNeed', { task: task.title, label: label(action), why: why.slice(0, 300), roleId: role.id }), kind: 'code' }, msg('rerouteSum', { label: label(action) }))
    }

    const escalate: HandlerCtx['escalate'] = async (proposal, reason, followup, decision) => {
      if (fromChat) return needOwner(proposal)
      if (followup && core.redLinesOf(role).has(followup.action)) return needOwner(proposal)
      const fLevel = followup ? await core.effectiveLevel(role.id, followup.action, role.tools[followup.action]) : undefined
      const route = escalationRoute({ decisionType: decision?.type, reason, followupAction: followup?.action ?? null, followupInput: followup?.input, followupLevel: fLevel }, project, (name) => core.registry.getAction(name))
      // 待確認只收「按同意會真的執行」的：沒有後續動作＝同意了也不會發生任何事 → 直接交老闆（通報），不建待確認、也不當做完
      if (route.route === 'close' || route.route === 'manual' || !followup) return needOwner(proposal)
      if (route.route === 'run') return runAct(followup.action, followup.input, proposal.slice(0, 200))
      if (route.route === 'delegate') return reroute(followup.action, followup.input, proposal)
      const dec = validateDecisionMeta(
        {
          ...(decision ?? {
            title: msg('decTitle', { role: role.title, label: label(followup.action) }),
            why: msg('decWhy', { role: role.title, task: task.title, proposal }).slice(0, 400),
            effect: msg('decEffect', { role: role.title, label: label(followup.action) }),
            scope: msg('decScope', { task: task.title }),
            revertible: false,
          }),
          type: route.type,
        },
        project.ownerTypes,
        project.locale,
      )
      if (!dec.ok) return { kind: 'retry', error: reviseMessage(dec.missing, project.locale) }
      const r = await core.act(role.id, 'escalate_to_owner', { proposal, reason: reason ?? 'other', followup, decision: dec.meta }, {
        taskId: task.id, ref, notify, summary: proposal.slice(0, 400), approvalTtlMs: ESCALATE_TTL_MS,
      })
      if (r.status === 'awaiting_approval') return { kind: 'awaiting', shortCode: r.shortCode, summary: msg('awaiting', { code: r.shortCode }) }
      if (r.status === 'done') return { kind: 'done', summary: msg('escalateDirect'), actionId: r.actionId }
      if (r.status === 'failed') return { kind: 'failed', error: r.error }
      if (r.reason === 'not_owner_matter') return reroute(followup.action, followup.input, proposal)
      return { kind: 'retry', error: msg('escalateBlocked', { reason: r.reason, detail: r.detail }) }
    }

    /** 規劃器挑的動作結果是「什麼都沒發生」：不算做完，請技術長補一個做得到的工具 */
    const nothingDone = (action: string, result: unknown): string | null => {
      const h = core.registry.getAction(action)
      let nothing = false
      try { nothing = !!h?.nothingHappened?.(result) } catch { nothing = false }
      const ob = result && typeof result === 'object' ? (result as Record<string, unknown>) : null
      if (!nothing && ob) {
        const st = typeof ob.status === 'string' ? ob.status : ''
        if (/^(no_|skip|noop|nothing|empty|none)/.test(st)) nothing = true
        else if (typeof ob.skipped === 'string' && ob.skipped) nothing = true
        else {
          const counts = ['sent', 'users', 'created', 'count', 'queued', 'pushed'].filter((k) => typeof ob[k] === 'number')
          if (counts.length && counts.every((k) => ob[k] === 0)) nothing = true
        }
      }
      if (!nothing) return null
      return [ob?.status, ob?.skipped, ob?.reason].filter((x) => typeof x === 'string' && x).join(msg('listSep')) || msg('nothingDefault')
    }

    /** 會對外產出的動作：input 裡的字串送出前先檢查 */
    const outputProblems = async (action: string, input: Record<string, unknown>): Promise<OutputCheckResult> => {
      const kind = specs.outputKind(action)
      if (!kind) return { ok: true, problems: [] }
      const text = Object.values(input).filter((v) => typeof v === 'string').join('\n')
      if (!text.trim()) return { ok: true, problems: [] }
      return checkOutput({ text, kind, agentId: role.id, taskId: task.id, action })
    }

    const exec: HandlerCtx['exec'] = async (plan) => {
      if (plan.plan === 'act') {
        const i = plan.input as { summary?: unknown; title?: unknown }
        const sum = plan.summary ?? (typeof i.summary === 'string' ? i.summary : typeof i.title === 'string' ? i.title : undefined)
        const out = await runAct(plan.action, plan.input, sum)
        if (out.kind === 'done' && 'result' in out) {
          const why = nothingDone(plan.action, out.result)
          if (why) return runAct('request_tool', { tool: `${plan.action}_fit`, need: msg('fitNeed', { task: task.title, s: sum ?? plan.action, action: plan.action, why }), kind: 'code' }, msg('fitSum', { s: sum ?? plan.action, why }))
        }
        return out
      }
      if (plan.plan === 'delegate') {
        const p = (task.payload ?? {}) as { depth?: unknown; children?: { assignee?: string }[]; tool_rejected?: boolean; from_chat?: unknown }
        const depth = Number(p.depth ?? 0)
        const parentAssignee = task.parent_task_id ? (await loadTask(task.parent_task_id))?.assignee : null
        const backAlready = (p.children ?? []).some((c) => c.assignee === plan.to)
        if (depth >= 2 || plan.to === parentAssignee || plan.to === task.created_by || backAlready) {
          const n = depth + 1
          if (fromChat) return needOwner(msg('hopsChat', { role: role.title, task: task.title, n, to: plan.to, title: plan.title }))
          if (p.tool_rejected) return escalate(msg('hopsRejected', { role: role.title, task: task.title, n }), 'other')
          return runAct('request_tool', { tool: `${task.type}_direct`, need: msg('hopsNeed', { task: task.title, n, to: plan.to, title: plan.title, roleId: role.id }), kind: 'code' }, msg('hopsSum', { task: task.title }))
        }
        if (fromChat && o.noDelegateFromChat?.includes(plan.to)) return needOwner(msg('noDelegateChat', { role: role.title, to: plan.to, title: plan.title }))
        const out = await runAct('delegate_task', { to: plan.to, title: plan.title, detail: plan.detail ?? null, payload: { depth: depth + 1, ...(plan.difficulty ? { difficulty: plan.difficulty } : {}), ...(fromChat ? { from_chat: p.from_chat } : {}) } }, msg('delegatedTo', { to: plan.to, title: plan.title }))
        if (out.kind === 'done') return { kind: 'waiting_child', childId: String((out.result as { taskId?: string })?.taskId ?? ''), to: plan.to, summary: out.summary }
        return out
      }
      if (plan.plan === 'owner') return escalate(plan.proposal, plan.reason, plan.followup, plan.decision)
      if (plan.plan === 'close') {
        const kids = ((task.payload as { children?: { status?: string; summary?: string }[] } | null)?.children ?? [])
        if (!kids.length) return { kind: 'failed', error: msg('closeNoKids') }
        return { kind: 'done', summary: msg('closeSum', { s: plan.summary, kids: kids.map((k) => k.summary ?? k.status).join(msg('kidsSep')).slice(0, 200) }), result: { closed_by_children: kids } }
      }
      // gap
      if (fromChat) return needOwner(msg('gapChat', { role: role.title, tool: plan.tool, need: plan.need }))
      if ((task.payload as { tool_rejected?: boolean } | null)?.tool_rejected) {
        return escalate(msg('gapRejected', { role: role.title, task: task.title, tool: plan.tool, need: plan.need }), 'other')
      }
      return runAct('request_tool', { tool: plan.tool, need: plan.need, kind: plan.kind ?? 'code' }, msg('toolMissingSum', { tool: plan.tool }))
    }

    const plan: HandlerCtx['plan'] = async (extra) => {
      const kids = (task.payload as { children?: unknown[] } | null)?.children
      const hint = kids?.length ? msg('kidsHint') : ''
      let note = [extra, hint].filter(Boolean).join('\n') || undefined
      for (let round = 0; round < 2; round++) {
        const p = await planTask({ core, specs, runner: o.runner, guard: o.guard, context: o.context }, role, task, note)
        if (!p.plan) {
          if (p.skippedAi) return { kind: 'retry', error: msg('aiCapRetry', { r: p.skippedAi }) }
          return { kind: 'failed', error: msg('planFailedWith', { e: p.error ?? msg('unknown') }) }
        }
        // 對外產出：送出前檢查，不過就帶著問題重寫一次；還不過就不發（K2-5 checkOutput）
        if (p.plan.plan === 'act') {
          const chk = await outputProblems(p.plan.action, p.plan.input)
          if (!chk.ok) {
            if (round === 0) {
              note = [note, msg('checkRetryNote', { p: chk.problems.join(msg('kidsSep')) })].filter(Boolean).join('\n')
              continue
            }
            return { kind: 'done', summary: msg('checkBlockedSum', { p: chk.problems.join(msg('kidsSep')).slice(0, 300) }), result: { blocked_by_check: true, problems: chk.problems } }
          }
        }
        return exec(p.plan)
      }
      return { kind: 'failed', error: msg('planFailed') }
    }

    return { role, task, notify, runAct, escalate, exec, plan, checkOutput: (c) => checkOutput({ ...c, agentId: role.id, taskId: task.id }) }
  }

  // ─────────── 處理器 ───────────

  function registerHandler(key: string, h: Handler) {
    if (!/^(\*|[a-z][a-z0-9_]*):[a-z][a-z0-9_]*$/.test(key)) throw new Error(msg('handlerKey', { key }))
    handlers.set(key, h)
  }

  function findHandler(task: InboxTask): Handler | null {
    if (task.assignee === COO && (task.payload as { takeover?: unknown } | null)?.takeover) return handlers.get('__coo_takeover') ?? null
    return handlers.get(`${task.assignee}:${task.type}`) ?? handlers.get(`*:${task.type}`) ?? null
  }

  async function processTask(task: InboxTask, notify = o.notify): Promise<StepOutcome> {
    const role = core.getRole(task.assignee)
    if (!role) return { kind: 'failed', error: msg('noSuchAgent', { id: task.assignee }) }
    const ctx = makeCtx(role, task, notify)
    const h = findHandler(task)
    try {
      return h ? await h(ctx) : await ctx.plan()
    } catch (e) {
      return { kind: 'failed', error: errMessage(e) }
    }
  }

  /** 要老闆處理：任務結束成 failed（result.needs_owner，巡查不會再轉營運長）＋寫一則老闆通報 */
  async function markNeedsOwner(task: InboxTask, summary: string): Promise<void> {
    if (['done', 'cancelled'].includes(task.status)) return
    const s = summary.slice(0, 500)
    await patchTask(
      task,
      { status: 'failed', blocked_on: null, finished_at: nowIso(), last_error: s, result: toJson({ needs_owner: true, summary: s }) },
      { from: task.assignee, to: 'owner', reason: 'needs_owner' },
    )
    if (!o.alerts) return
    try {
      await o.alerts.raise({ kind: 'task_needs_owner', key: `task_needs_owner:${task.id}`, title: msg('needsOwnerTitle', { title: task.title }).slice(0, 200), body: s, meta: { task_id: task.id, assignee: task.assignee } })
    } catch {
      // 通報寫不進去不影響任務的結局（任務上已經標好 needs_owner）
    }
  }

  async function finalize(task: InboxTask, out: StepOutcome): Promise<void> {
    const fresh = (await loadTask(task.id)) ?? task
    switch (out.kind) {
      case 'done':
        if (!['done', 'cancelled'].includes(fresh.status)) {
          await store.updateTask(task.id, {
            status: 'done', finished_at: nowIso(), last_error: null,
            result: toJson({ summary: out.summary.slice(0, 500), action_id: out.actionId ?? null, result: shorten(out.result) }),
          })
        }
        return
      case 'needs_owner':
        await markNeedsOwner(fresh, out.summary)
        return
      case 'awaiting':
      case 'handed':
        return
      case 'blocked_cto':
        await patchTask(fresh, { status: 'doing', blocked_on: 'cto', last_error: null }, { from: fresh.assignee, to: CTO, reason: 'no_tool', cto_task: out.ctoTaskId })
        return
      case 'waiting_child':
        await patchTask(fresh, { status: 'doing', blocked_on: 'child', last_error: null }, { from: fresh.assignee, to: out.to, reason: 'delegated', child_task: out.childId })
        return
      case 'waiting_dev':
        await queueLocalDev(fresh)
        return
      case 'retry':
        await store.updateTask(task.id, { status: 'todo', last_error: out.error.slice(0, 500) }, { ifStatus: 'doing' })
        return
      case 'failed': {
        if (fresh.attempts >= MAX_FAILS) {
          if (fresh.assignee === COO) {
            const coo = core.getRole(COO)
            const r = coo ? await makeCtx(coo, fresh).escalate(msg('cooMaxEsc', { title: fresh.title, n: fresh.attempts, err: out.error.slice(0, 300) }), 'other') : null
            if (r?.kind === 'done' || r?.kind === 'needs_owner') await finalize(fresh, r)
            else if (r?.kind !== 'awaiting') await store.updateTask(task.id, { status: 'todo', last_error: out.error.slice(0, 500) })
            return
          }
          await handTo(fresh, COO, 'failed', { takeover: { reason: 'failed', from: fresh.assignee, last_error: out.error.slice(0, 500) } })
          await store.updateTask(task.id, { attempts: 0, last_error: out.error.slice(0, 500) })
          return
        }
        await store.updateTask(task.id, { status: 'todo', last_error: out.error.slice(0, 500) }, { ifStatus: 'doing' })
        return
      }
    }
  }

  async function runInbox(opts: { limit?: number; taskIds?: string[]; notify?: Notify; deadlineMs?: number } = {}) {
    const started = Date.now()
    const deadline = opts.deadlineMs ?? 200_000
    const rows = (await store.listTasks({
      status: ['todo'], blockedOn: null, notTypes: ['adhoc'], ...(opts.taskIds?.length ? { ids: opts.taskIds } : {}),
      order: 'inbox', limit: opts.taskIds?.length ? opts.taskIds.length : (opts.limit ?? 12),
    })) as InboxTask[]
    const out: { taskId: string; agent: string; type: string; outcome: StepOutcome['kind']; detail: string }[] = []
    const enabled = new Map<string, boolean>()
    for (const t of rows) {
      if (Date.now() - started > deadline) break
      const role = core.getRole(t.assignee)
      if (!role) { out.push({ taskId: t.id, agent: t.assignee, type: t.type, outcome: 'failed', detail: msg('noSuchAgentShort') }); continue }
      if (!enabled.has(role.id)) enabled.set(role.id, await core.isAgentEnabled(role))
      if (!enabled.get(role.id)) { out.push({ taskId: t.id, agent: t.assignee, type: t.type, outcome: 'retry', detail: msg('agentOff', { role: role.title }) }); continue }
      const at = nowIso()
      const claimed = await store.updateTask(t.id, { status: 'doing', started_at: at, inbox_at: t.inbox_at ?? at, attempts: (t.attempts ?? 0) + 1 }, { ifStatus: 'todo', ifAttempts: t.attempts ?? 0 })
      if (!claimed) continue
      const task: InboxTask = { ...t, status: 'doing', inbox_at: t.inbox_at ?? at, attempts: (t.attempts ?? 0) + 1 }
      const res = await processTask(task, opts.notify ?? o.notify)
      await finalize(task, res)
      await o.context?.learnFromTask?.(task, res).catch(() => 0)
      out.push({ taskId: t.id, agent: t.assignee, type: t.type, outcome: res.kind, detail: 'summary' in res ? res.summary : res.error })
    }
    return out
  }

  // ─────────── 巡查 ───────────

  /** 這列待確認在決定人的清單看得到嗎（有白話三段、種類在授權種類裡） */
  function visibleToOwner(r: ApprovalRow): boolean {
    return !!fromApprovalRow(core, r)
  }

  async function logAuto(target: { type: string; id: string }, detail: Record<string, unknown>) {
    await store.insertActionLog({ actor: 'system', actor_role: 'system', action: '待確認自動處理', target_type: target.type, target_id: target.id, detail: toJson(detail), status: 'success' }).catch(() => null)
  }

  /** ① 看不見或不屬於授權種類的待確認：收掉改走團隊　② 卡在等決定人但已經沒有待確認的任務：結案 */
  async function sweepApprovals(notify = o.notify): Promise<{ rerouted: string[]; unstuck: string[] }> {
    const rep = { rerouted: [] as string[], unstuck: [] as string[] }
    for (const r of await store.listPendingApprovals(nowIso())) {
      if (visibleToOwner(r)) continue
      const closed = await store.updateApprovalIfPending(r.id, {
        status: 'expired', decided_by: 'system', decided_at: nowIso(),
        decision_note: msg('autoCloseNote'),
      })
      if (!closed) continue
      const role = core.getRole(r.agent_id)
      const task = await loadTask(r.task_id)
      let outcome = msg('noTaskToTake')
      if (role && task && task.status === 'awaiting_approval') {
        await store.updateTask(task.id, { status: 'doing' }, { ifStatus: 'awaiting_approval' })
        const doing = { ...task, status: 'doing' as const }
        const ctx = makeCtx(role, doing, notify)
        const inp = (r.input && typeof r.input === 'object' ? r.input : {}) as Record<string, unknown>
        let res: StepOutcome
        if (r.action === 'escalate_to_owner') {
          const f = inp.followup as { action?: string; input?: Record<string, unknown> } | undefined
          res = await ctx.escalate(String(inp.proposal ?? r.summary), typeof inp.reason === 'string' ? inp.reason : undefined, f?.action ? { action: f.action, input: f.input ?? {} } : undefined, (inp.decision as DecisionMeta) ?? undefined)
        } else {
          res = await ctx.runAct(r.action, inp, r.summary)
        }
        await finalize(doing, res)
        outcome = 'summary' in res ? res.summary : res.error
      }
      await logAuto({ type: 'agent_approval', id: r.id }, { agent_id: r.agent_id, action: r.action, short_code: r.short_code, task_id: r.task_id, outcome: outcome.slice(0, 500) })
      rep.rerouted.push(r.id)
    }
    const hourAgo = new Date(now().getTime() - 3600_000).toISOString()
    for (const t of await store.listTasks({ status: ['awaiting_approval'], createdBefore: hourAgo, limit: 100 })) {
      const list = await store.listApprovalsByTask(t.id)
      if (list.some((a) => a.status === 'pending')) continue
      if (list[0] && list[0].created_at > hourAgo) continue
      const last: string = list[0]?.status ?? 'none'
      const ok = await store.updateTask(t.id, {
        status: 'done', finished_at: nowIso(),
        result: toJson({ summary: msg('unstuckSum', { st: last === 'expired' ? msg('stExpired') : last === 'none' ? msg('stNone') : last }), reason: 'approval_closed', approval_status: last }),
      }, { ifStatus: 'awaiting_approval' })
      if (ok) {
        rep.unstuck.push(t.id)
        await logAuto({ type: 'agent_task', id: t.id }, { reason: msg('unstuckLog'), approval_status: last })
      }
    }
    return rep
  }

  async function sweep(opts: { notify?: Notify } = {}) {
    const notify = opts.notify ?? o.notify
    const rep = {
      expired: 0, approvalsReconciled: [] as string[], approvalsRerouted: [] as string[], tasksUnstuck: [] as string[], failedToCoo: [] as string[], overdueToCoo: [] as string[],
      overdueToOwner: [] as string[], toolReturned: [] as string[], toolWaitingDev: [] as string[], childReturned: [] as string[], toolLive: [] as string[], localDevGaveUp: [] as string[],
    }
    const coo = core.getRole(COO)

    // ① 待確認過期（收件匣的交營運長重送，其他收掉）
    rep.expired = await core.expireStaleApprovals()
    // ①-1 同意了卻一直沒有執行紀錄（同意後當掉）：補 failed 紀錄、任務標 failed、通報老闆
    for (const r of await core.reconcileApprovals()) {
      rep.approvalsReconciled.push(r.approval.id)
      if (r.status === 'done' || !o.alerts) continue
      await o.alerts.raise({
        kind: 'task_needs_owner', key: `approval_unsettled:${r.approval.id}`, title: msg('unsettledTitle', { s: r.approval.summary }).slice(0, 200),
        body: msg('unsettledBody', { code: r.approval.short_code, at: r.approval.decided_at ?? '?', by: r.approval.decided_by ?? '?' }),
        meta: { approval_id: r.approval.id, task_id: r.approval.task_id },
      }).catch(() => null)
    }
    // ⓪ 看不見或不屬於授權的待確認
    const ap = await sweepApprovals(notify)
    rep.approvalsRerouted = ap.rerouted
    rep.tasksUnstuck = ap.unstuck

    // ② 失敗 → 營運長
    const since = new Date(now().getTime() - 30 * 86_400_000).toISOString()
    for (const t of (await store.listTasks({ status: ['failed'], inboxed: true, createdAfter: since, limit: 50 })) as InboxTask[]) {
      // 已經交老闆了（通報過）、或同意後執行中斷（可能做了一半，重來可能重複花錢）：不再轉一圈
      const tr = t.result as { needs_owner?: unknown; approval_unsettled?: unknown } | null
      if (tr?.needs_owner || tr?.approval_unsettled) continue
      const err = String((t.result as { error?: string } | null)?.error ?? t.last_error ?? msg('runFailed'))
      if (t.assignee === COO) {
        if (!coo) continue
        const r = await makeCtx(coo, t, notify).escalate(msg('cooFailedEsc', { title: t.title, err: err.slice(0, 300) }), 'other')
        if (r.kind === 'awaiting' || r.kind === 'needs_owner') rep.overdueToOwner.push(t.id)
        if (r.kind === 'done' || r.kind === 'needs_owner') await finalize(t, r)
        continue
      }
      await handTo(t, COO, 'failed', { takeover: { reason: 'failed', from: t.assignee, last_error: err.slice(0, 500) } })
      await store.updateTask(t.id, { attempts: 0, finished_at: null, last_error: err.slice(0, 500) })
      rep.failedToCoo.push(t.id)
    }

    // ③ 逾期（todo，或收件匣接手中的 doing；卡在誰的不算）
    for (const t of (await store.listTasks({ status: ['todo', 'doing'], blockedOn: null, dueBefore: nowIso(), notTypes: ['adhoc', 'weekly_plan'], limit: 100 })) as InboxTask[]) {
      if (t.status === 'doing' && !t.inbox_at) continue // 排程自己開的追蹤單（ci_fix、duty_job_alert…）不算
      if (t.assignee === COO) {
        if (!coo) continue
        const claimed = await store.updateTask(t.id, { status: 'doing', inbox_at: t.inbox_at ?? nowIso(), started_at: nowIso() }, { ifStatus: t.status })
        if (!claimed) continue
        const r = await makeCtx(coo, { ...t, status: 'doing' }, notify).escalate(msg('cooOverdueEsc', { title: t.title, last: t.last_error ? t.last_error.slice(0, 200) : null }), 'other')
        if (r.kind === 'awaiting') {
          rep.overdueToOwner.push(t.id)
          await patchTask(t, {}, { from: COO, to: 'owner', reason: 'overdue' })
        } else if (r.kind === 'needs_owner') {
          rep.overdueToOwner.push(t.id)
          await finalize({ ...t, status: 'doing' }, r)
        } else if (r.kind === 'done') {
          await finalize({ ...t, status: 'doing' }, r)
        } else {
          await store.updateTask(t.id, { status: 'todo', due_at: new Date(now().getTime() + 3600_000).toISOString() })
        }
        continue
      }
      await handTo(t, COO, 'overdue', { takeover: { reason: 'overdue', from: t.assignee, last_error: t.last_error } })
      await store.updateTask(t.id, { attempts: 0 })
      rep.overdueToCoo.push(t.id)
    }

    // ④-0 本機開發：上線了結案、試到放棄的結案成補不了
    const ld = await sweepLocalDev()
    rep.toolLive = ld.live
    rep.localDevGaveUp = ld.gaveUp

    // ④ 等技術長的：補工具那張結束了 → 工具有了回原員工；被取消 → 回原員工並標 tool_rejected
    for (const t of (await store.listTasks({ blockedOn: 'cto', limit: 50 })) as InboxTask[]) {
      const kids = await store.listTasks({ parentTaskId: t.id, assignee: CTO, type: 'build_tool', order: 'created_desc', limit: 1 })
      const kid = kids[0]
      if (!kid || !['done', 'cancelled'].includes(kid.status)) continue
      const kp = (kid.payload ?? {}) as { tool?: string; kind?: string }
      const tool = String(kp.tool ?? '')
      const kind = kp.kind === 'view' ? 'view' : 'code'
      if (kid.status === 'cancelled') {
        await handTo(t, t.assignee, 'tool_rejected', { tool_rejected: true, tool }, msg('toolRejectedNote', { tool }))
        rep.toolReturned.push(t.id)
        continue
      }
      if (await toolExists({ tool, forAgent: t.assignee, kind })) {
        await handTo(t, t.assignee, 'tool_ready', { tool_ready: kind === 'view' ? { view: tool, use: 'query_view' } : { action: tool } }, msg('toolReadyNote', { tool }))
        rep.toolReturned.push(t.id)
      } else {
        await patchTask(t, { blocked_on: 'dev', payload: toJson({ ...(t.payload ?? {}), waiting_tool: { tool, kind } }) }, { from: CTO, to: 'dev', reason: 'needs_dev', note: msg('waitDeployNote', { tool }) })
        rep.toolWaitingDev.push(t.id)
      }
    }

    // ⑤ 等上線的原任務（不是本機開發佇列那張）：工具有了就回來
    for (const t of (await store.listTasks({ blockedOn: 'dev', limit: 50 })) as InboxTask[]) {
      const w = ((t.payload ?? {}) as { waiting_tool?: { tool: string; kind?: string } }).waiting_tool
      if (!w?.tool || devStateOf(t.payload as Json)) continue
      if (await toolExists({ tool: w.tool, forAgent: t.assignee, kind: w.kind === 'view' ? 'view' : 'code' })) {
        await handTo(t, t.assignee, 'tool_ready', { tool_ready: { action: w.tool }, waiting_tool: null }, msg('toolLiveNote', { tool: w.tool }))
        rep.toolReturned.push(t.id)
      }
    }

    // ⑥ 等子任務的：子任務都結束了 → 帶著結果回原員工
    for (const t of (await store.listTasks({ blockedOn: 'child', limit: 50 })) as InboxTask[]) {
      const list = (await store.listTasks({ parentTaskId: t.id, notTypes: ['build_tool'] })) as InboxTask[]
      if (!list.length || list.some((k) => !['done', 'cancelled'].includes(k.status))) continue
      await handTo(t, t.assignee, 'child_done', {
        children: list.map((k) => {
          const r = (k.result ?? {}) as { summary?: string; reason?: string; error?: string }
          return { assignee: k.assignee, status: k.status, summary: String(r.summary ?? r.reason ?? r.error ?? '').slice(0, 300) }
        }),
      }, msg('childDoneNote', { n: list.length }))
      rep.childReturned.push(t.id)
    }
    return rep
  }

  // ─────────── 通用規則型處理器 ───────────

  /** 技術長補工具：有了就交回；唯讀 view 讓專案建；要寫程式的排本機開發；本機不可用＝結案成補不了（不送老闆） */
  registerHandler(`${CTO}:build_tool`, async (ctx) => {
    const p = (ctx.task.payload ?? {}) as { tool?: string; need?: string; kind?: 'view' | 'code'; for_agent?: string }
    const tool = String(p.tool ?? '')
    const forAgent = String(p.for_agent ?? '')
    const kind = p.kind === 'view' ? 'view' : 'code'
    if (await toolExists({ tool, forAgent, kind })) return { kind: 'done', summary: msg('toolExists', { tool, who: forAgent }), result: { tool, kind, ready: true } }
    if (kind === 'view' && o.buildView) {
      const built = await o.buildView({ tool, need: String(p.need ?? ''), forAgent, task: ctx.task }).catch(() => false)
      if (built) return { kind: 'done', summary: msg('viewBuilt', { tool, who: forAgent }), result: { tool, kind, ready: true } }
    }
    const who = core.getRole(forAgent)?.title ?? forAgent
    if (!localDevGaveUp(ctx.task) && (await localDevOn())) return { kind: 'waiting_dev', summary: msg('toolToDev', { tool, who }) }
    await store.updateTask(ctx.task.id, {
      status: 'cancelled', finished_at: nowIso(),
      result: toJson({ reason: 'tool_unavailable', summary: msg('toolUnavailableResult', { tool, gaveUp: localDevGaveUp(ctx.task), who }) }),
    })
    return { kind: 'done', summary: msg('toolUnavailableSum', { tool, who }) }
  })

  /** 營運長接手（逾期、失敗、待確認過期） */
  handlers.set('__coo_takeover', async (ctx) => {
    const t = ctx.task
    const tk = ((t.payload ?? {}) as { takeover?: { reason?: string; from?: string; last_error?: string; approval?: { agent_id: string; action: string; input: Record<string, unknown>; summary: string; short_code?: string } } }).takeover ?? {}
    if (tk.reason === 'approval_expired' && tk.approval) {
      const ap = tk.approval
      const origin = tk.from && core.getRole(tk.from) ? tk.from : ap.agent_id
      await patchTask(t, { assignee: origin, payload: toJson({ ...(t.payload ?? {}), takeover: null }) }, { from: COO, to: 'owner', reason: 'resend', note: msg('resendNote', { code: ap.short_code ?? '' }) })
      const r = await core.act(ap.agent_id, ap.action, ap.input, { taskId: t.id, notify: ctx.notify, summary: msg('resendSummary', { s: ap.summary }).slice(0, 400), approvalTtlMs: ESCALATE_TTL_MS })
      if (r.status === 'awaiting_approval') return { kind: 'awaiting', shortCode: r.shortCode, summary: msg('resendAwait', { code: r.shortCode }) }
      if (r.status === 'done') return { kind: 'done', summary: msg('resendDone'), actionId: r.actionId }
      if (r.status === 'failed') return { kind: 'failed', error: r.error }
      return { kind: 'retry', error: msg('resendBlocked', { r: r.reason }) }
    }
    const tries = ((t.escalations as Escalation[]) ?? []).filter((e) => e.to === COO).length
    const from = tk.from ?? t.origin_assignee ?? '?'
    if (tries >= 3 || from === COO) {
      return ctx.escalate(msg('takeoverMax', { title: t.title, n: tries, last: String(tk.last_error ?? t.last_error ?? msg('overdue')).slice(0, 300) }), 'other')
    }
    const fromRole = core.getRole(from)
    const failed = tk.reason === 'failed'
    const extra = msg('takeoverExtra', { from, fromTitle: fromRole?.title ?? '?', failed, err: String(tk.last_error ?? t.last_error ?? msg('none')).slice(0, 300) })
    const out = await ctx.plan(extra)
    if (out.kind === 'failed' || out.kind === 'retry') {
      return ctx.escalate(msg('takeoverNoPlan', { title: t.title, from: fromRole?.title ?? from, failed, e: 'error' in out ? out.error.slice(0, 200) : '' }), 'other')
    }
    if (out.kind === 'handed') {
      const fresh = await loadTask(t.id)
      if (fresh) await patchTask(fresh, { payload: toJson({ ...(fresh.payload ?? {}), takeover: null }) })
    }
    return out
  })

  /** 測試紅燈：那條分支已經轉綠就結案；不然排進技術長的本機開發修（修好推上去、CI 轉綠由 ci-report 結案） */
  registerHandler('*:ci_fix', async (ctx) => {
    const p = (ctx.task.payload ?? {}) as { branch?: string; failed_tests?: string[] }
    if (p.branch && o.ciGreen && (await o.ciGreen(p.branch).catch(() => false))) return { kind: 'done', summary: msg('ciGreen', { b: p.branch }) }
    if (!localDevGaveUp(ctx.task) && (await localDevOn())) return { kind: 'waiting_dev', summary: msg('ciQueued', { tests: (p.failed_tests ?? []).slice(0, 3).join(msg('listSep')) || msg('ciSeeCi') }) }
    return ctx.plan(msg('ciPlanNote'))
  })

  /** 排程停了或失敗：恢復了就結案；兩天沒恢復轉技術長 */
  registerHandler('*:duty_job_alert', async (ctx) => {
    const p = (ctx.task.payload ?? {}) as { job?: string; fix_sent?: boolean }
    const job = String(p.job ?? ctx.task.ref_id ?? '')
    const st = o.dutyHealth && job ? await o.dutyHealth(job).catch(() => 'unknown' as const) : 'unknown'
    if (st === 'ok') return { kind: 'done', summary: msg('dutyOk', { job }) }
    const ageH = (now().getTime() - Date.parse(ctx.task.created_at)) / 3600_000
    if (ageH >= 48 && !p.fix_sent && ctx.role.id !== CTO) {
      await store.updateTask(ctx.task.id, { payload: toJson({ ...(ctx.task.payload ?? {}), fix_sent: true }) })
      return ctx.exec({ plan: 'delegate', to: CTO, title: msg('dutyFixTitle', { job }), detail: msg('dutyFixDetail', { job, role: ctx.role.title }) })
    }
    return { kind: 'retry', error: msg('dutyRetry', { job, st }) }
  })

  /** 資深產品經理派的調整：那位 PM 有登記「補規劃」就照它跑，沒有就交規劃器 */
  const pmRefreshers = new Map<string, Handler>()
  let qualityFixer: Handler | null = null
  registerHandler('*:pm_adjust', async (ctx) => {
    if ((ctx.task.payload as { quality?: unknown } | null)?.quality && qualityFixer) return qualityFixer(ctx)
    const r = pmRefreshers.get(ctx.role.id)
    if (r) return r(ctx)
    return ctx.plan(String((ctx.task.payload as { detail?: string } | null)?.detail ?? ''))
  })

  return {
    core,
    specs,
    registerToolSpec: (name: string, spec: Parameters<ToolSpecs['register']>[1]) => specs.register(name, spec),
    registerHandler,
    registerPmRefresher: (agentId: string, h: Handler) => { pmRefreshers.set(agentId, h) },
    /** 品質問題的自動修正（pm_adjust／content_fix 帶 payload.quality 的走它） */
    registerQualityFixer: (h: Handler) => { qualityFixer = h; registerHandler('*:content_fix', h) },
    findHandler,
    makeCtx,
    processTask,
    finalize,
    runInbox,
    sweep,
    sweepApprovals,
    sweepLocalDev,
    queueLocalDev,
    localDevGaveUp,
    handTo,
    patchTask,
    loadTask,
    toolExists,
    checkOutput,
    ids: { coo: COO, cto: CTO },
  }
}

export type Inbox = ReturnType<typeof createInbox>
export type { Plan }
