/**
 * 老闆待確認：只收「真的要決定人決定、按同意會真的執行」的事。
 * 清單＝agent_approvals 還沒決定、沒過期、而且 input.decision 有合格白話三段的。
 * 決定 decide：approve（真的執行並回結果）｜reject｜revise（駁回並把任務退回原員工改完再送）。
 */
import type { AgentCore } from '../agentCore/core'
import type { ApprovalRow } from '../store/types'
import { isDecider } from './deciders'
import { validateDecisionMeta, type DecisionType } from './text'
import { tr } from '../i18n'
import { M } from './messages'

export * from './text'
export * from './gate'
export * from './deciders'

export type DecideAction = 'approve' | 'reject' | 'revise'

export interface OwnerDecision {
  id: string
  type: DecisionType
  title: string
  why: string
  effect: string
  scope: string
  revertible: boolean
  revertNote: string | null
  agent: { id: string; title: string }
  status: 'pending' | 'approved' | 'rejected'
  created_at: string
  expires_at: string | null
}

export interface DecideResult {
  ok: boolean
  executed: boolean
  message: string
  result?: unknown
}

export function fromApprovalRow(core: Pick<AgentCore, 'getRole' | 'project'>, r: ApprovalRow): OwnerDecision | null {
  const v = validateDecisionMeta((r.input as { decision?: never } | null)?.decision, core.project.ownerTypes, core.project.locale)
  if (!v.ok || v.meta.type === 'other') return null
  const role = core.getRole(r.agent_id)
  return {
    id: r.id, type: v.meta.type, title: v.meta.title, why: v.meta.why, effect: v.meta.effect, scope: v.meta.scope,
    revertible: v.meta.revertible, revertNote: v.meta.revertNote ?? null,
    agent: { id: r.agent_id, title: role?.title ?? r.agent_id },
    status: r.status === 'approved' ? 'approved' : r.status === 'rejected' ? 'rejected' : 'pending',
    created_at: r.created_at, expires_at: r.expires_at,
  }
}

export async function listPending(core: AgentCore): Promise<OwnerDecision[]> {
  const rows = await core.store.listPendingApprovals(core.now().toISOString())
  return rows.map((r) => fromApprovalRow(core, r)).filter((d): d is OwnerDecision => !!d)
}

/** 會議外的決定：任何一位決定人按了就生效 */
export async function decide(core: AgentCore, id: string, action: DecideAction, note: string, by: string): Promise<DecideResult> {
  const t = tr(M, core.project.locale)
  if (!isDecider(core.project.deciders, by)) return { ok: false, executed: false, message: t('onlyDecider') }
  const reason = note.trim()
  if (action === 'revise' && !reason) return { ok: false, executed: false, message: t('reviseNeedsNote') }
  const ap = await core.store.getApproval(id)
  if (!ap || !fromApprovalRow(core, ap)) return { ok: false, executed: false, message: t('notFoundOrPlain') }

  if (action === 'approve') {
    const res = await core.approve(id, { by })
    switch (res.status) {
      case 'done': return { ok: true, executed: true, message: t('executed'), result: res.result }
      case 'failed': return { ok: false, executed: false, message: t('approveFailed', { error: res.error }) }
      case 'expired': return { ok: false, executed: false, message: t('expired') }
      case 'not_pending': return { ok: false, executed: false, message: t('notPending', { s: String(res.current) }) }
      case 'not_found': return { ok: false, executed: false, message: t('notFound') }
      case 'forbidden': return { ok: false, executed: false, message: res.detail }
      case 'blocked': return { ok: false, executed: false, message: t('blocked', { reason: res.reason, detail: res.detail }) }
      default: return { ok: false, executed: false, message: t('notRun', { s: String(res.status) }) }
    }
  }
  const r = await core.reject(id, { by, reason: action === 'revise' ? t('reviseReason', { reason }) : reason || undefined })
  if (r.status !== 'rejected') return { ok: false, executed: false, message: t('notRejected', { revise: action === 'revise', s: String(r.status) }) }
  if (action === 'reject') return { ok: true, executed: false, message: t('rejected') }
  const task = await core.store.getTask(r.taskId)
  if (task) {
    await core.store.updateTask(r.taskId, {
      status: 'todo', attempts: 0, last_error: null, finished_at: null,
      payload: { ...((task.payload as object) ?? {}), owner_feedback: reason, owner_feedback_at: core.now().toISOString() },
    })
  }
  return { ok: true, executed: false, message: t('sentBack') }
}
