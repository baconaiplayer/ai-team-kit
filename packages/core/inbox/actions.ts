/**
 * 收件匣的「手」（每個員工都有，職位說明書 tools 一律 `...INBOX_TOOLS`）：
 *
 * - escalate_to_owner（L1）：送決定人的提案。同意那一刻才跑：有 followup 就照那份參數由原員工做一次（紅線與說明書沒列的一律不做）；
 *   沒有 followup＝同意、老闆自己處理。
 * - request_tool（L3）：派 build_tool 給技術長（子任務指回原任務），原任務由收件匣標成「等技術長」。
 * - delegate_task（L3）：拆小交給別的員工（子任務）。
 * - query_view（L3）：讀技術長補的唯讀 view（專案注入讀取方法；沒注入就丟錯，收件匣會當缺工具）。
 * - chat_task（L3）：在任務底下留一句話。
 * - reassign_task（L3，營運長）：把手上接手的任務改派給別人。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import type { Inbox } from './inbox'
import { tr } from '../i18n'
import { M } from './messages'

export interface InboxActionOptions {
  /** 讀唯讀 view（view 名、筆數）→ 列。專案自己決定只准讀哪些 */
  readView?: (view: string, limit: number) => Promise<unknown[]>
}

export function registerInboxActions(core: AgentCore, inbox: Inbox, o: InboxActionOptions = {}) {
  const CTO = inbox.ids.cto
  const msg = tr(M, core.project.locale)

  core.registerAction<{ proposal: string; reason?: string; followup?: { action: string; input: Record<string, unknown> } }, unknown>('escalate_to_owner', { ownerType: null,
    run: async (input, ctx) => {
      if (!input.followup) return { approved: true, followup: null, summary: msg('escApprovedNoFollowup', { p: input.proposal.slice(0, 120) }) }
      const r = await core.executeOwnerApproved({ agentId: ctx.agentId, action: input.followup.action, input: input.followup.input, taskId: ctx.taskId, approvalId: ctx.approvalId, ref: ctx.ref, estimatedCost: ctx.estimatedCost })
      if (r.status === 'blocked') return { approved: true, followup: input.followup.action, owner_does_it: true, note: `${r.reason}${r.detail ? `：${r.detail}` : ''}`, summary: msg('escOwnerDoesIt', { action: input.followup.action }) }
      if (r.status === 'failed') throw new Error(msg('escFollowupFailed', { action: input.followup.action, e: r.error }))
      return { approved: true, followup: input.followup.action, followup_action_id: r.actionId, result: r.result, summary: msg('escDone', { action: input.followup.action }) }
    },
    summarize: (input) => input.proposal.slice(0, 300),
  })

  core.registerAction<{ tool: string; need: string; kind?: 'view' | 'code' }, { ctoTaskId: string }>('request_tool', { ownerType: null,
    run: async (input, ctx) => {
      const role = core.getRole(ctx.agentId)
      const { id } = await core.createTask({
        createdBy: ctx.agentId, assignee: CTO, type: 'build_tool', title: msg('buildToolTitle', { tool: input.tool, who: role?.title ?? ctx.agentId }),
        payload: { tool: input.tool, need: input.need, kind: input.kind ?? 'code', for_agent: ctx.agentId, for_task: ctx.taskId }, parentTaskId: ctx.taskId,
      })
      return { ctoTaskId: id }
    },
    summarize: (input) => msg('requestToolSum', { tool: input.tool }),
  })

  core.registerAction<{ to: string; title: string; detail?: string | null; type?: string; payload?: Record<string, unknown>; ref?: { type: string; id: string }; dueHours?: number }, { taskId: string; to: string }>('delegate_task', { ownerType: null,
    run: async (input, ctx) => {
      if (!core.getRole(input.to)) throw new Error(msg('noSuchAgent', { id: input.to }))
      const dueHours = Number(input.dueHours)
      const { id } = await core.createTask({
        createdBy: ctx.agentId, assignee: input.to, type: input.type ?? 'delegated', title: input.title, ...(Number.isFinite(dueHours) && dueHours > 0 ? { dueHours: Math.min(dueHours, 14 * 24) } : {}),
        payload: { detail: input.detail ?? null, from_task: ctx.taskId, ...(input.payload ?? {}) }, ref: input.ref, parentTaskId: ctx.taskId,
      })
      return { taskId: id, to: input.to }
    },
    summarize: (input) => msg('delegatedTo', { to: input.to, title: input.title }),
  })

  core.registerAction<{ view: string; limit?: number }, { view: string; rows: unknown[]; count: number }>('query_view', { ownerType: null,
    run: async (input) => {
      if (!o.readView) throw new Error(msg('noReadView'))
      const view = String(input.view ?? '').toLowerCase()
      if (!/^[a-z][a-z0-9_]{2,62}$/.test(view)) throw new Error(msg('badView', { view }))
      const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200)
      const rows = await o.readView(view, limit)
      return { view, rows: rows.slice(0, 20), count: rows.length }
    },
    summarize: (input) => msg('readView', { view: input.view }),
  })

  core.registerAction<{ text: string }, { ok: true }>('chat_task', { ownerType: null,
    run: async (input, ctx) => {
      const t = await core.store.getTask(ctx.taskId)
      if (!t) throw new Error(msg('taskNotFound'))
      const p = (t.payload ?? {}) as Record<string, unknown>
      const chat = [...((p.chat as unknown[]) ?? []), { at: core.now().toISOString(), by: ctx.agentId, text: String(input.text ?? '').slice(0, 500) }].slice(-50)
      await core.store.updateTask(ctx.taskId, { payload: toJson({ ...p, chat }) })
      return { ok: true }
    },
    summarize: (input) => String(input.text ?? '').slice(0, 80),
  })

  core.registerAction<{ to: string; note?: string }, { taskId: string; to: string }>('reassign_task', { ownerType: null,
    run: async (input, ctx) => {
      if (!core.getRole(input.to)) throw new Error(msg('noSuchAgent', { id: input.to }))
      const task = await inbox.loadTask(ctx.taskId)
      if (!task) throw new Error(msg('taskNotFound'))
      await inbox.handTo(task, input.to, 'reassigned', { coo_note: input.note ?? null }, input.note)
      return { taskId: ctx.taskId, to: input.to }
    },
    summarize: (input) => msg('reassignSum', { to: input.to, note: input.note ? input.note.slice(0, 60) : null }),
  })
}
