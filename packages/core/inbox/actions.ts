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

export interface InboxActionOptions {
  /** 讀唯讀 view（view 名、筆數）→ 列。專案自己決定只准讀哪些 */
  readView?: (view: string, limit: number) => Promise<unknown[]>
}

export function registerInboxActions(core: AgentCore, inbox: Inbox, o: InboxActionOptions = {}) {
  const CTO = inbox.ids.cto

  core.registerAction<{ proposal: string; reason?: string; followup?: { action: string; input: Record<string, unknown> } }, unknown>('escalate_to_owner', { ownerType: null,
    run: async (input, ctx) => {
      if (!input.followup) return { approved: true, followup: null, summary: `決定人同意：${input.proposal.slice(0, 120)}（沒有後續動作，老闆自己處理）` }
      const r = await core.executeOwnerApproved({ agentId: ctx.agentId, action: input.followup.action, input: input.followup.input, taskId: ctx.taskId, approvalId: ctx.approvalId, ref: ctx.ref, estimatedCost: ctx.estimatedCost })
      if (r.status === 'blocked') return { approved: true, followup: input.followup.action, owner_does_it: true, note: `${r.reason}${r.detail ? `：${r.detail}` : ''}`, summary: `決定人同意：${input.followup.action} 由老闆自己做` }
      if (r.status === 'failed') throw new Error(`決定人同意了，但「${input.followup.action}」執行失敗：${r.error}`)
      return { approved: true, followup: input.followup.action, followup_action_id: r.actionId, result: r.result, summary: `決定人同意後已做：${input.followup.action}` }
    },
    summarize: (input) => input.proposal.slice(0, 300),
  })

  core.registerAction<{ tool: string; need: string; kind?: 'view' | 'code' }, { ctoTaskId: string }>('request_tool', { ownerType: null,
    run: async (input, ctx) => {
      const role = core.getRole(ctx.agentId)
      const { id } = await core.createTask({
        createdBy: ctx.agentId, assignee: CTO, type: 'build_tool', title: `補工具：${input.tool}（給${role?.title ?? ctx.agentId}）`,
        payload: { tool: input.tool, need: input.need, kind: input.kind ?? 'code', for_agent: ctx.agentId, for_task: ctx.taskId }, parentTaskId: ctx.taskId,
      })
      return { ctoTaskId: id }
    },
    summarize: (input) => `缺工具「${input.tool}」，派技術長補`,
  })

  core.registerAction<{ to: string; title: string; detail?: string | null; type?: string; payload?: Record<string, unknown>; ref?: { type: string; id: string }; dueHours?: number }, { taskId: string; to: string }>('delegate_task', { ownerType: null,
    run: async (input, ctx) => {
      if (!core.getRole(input.to)) throw new Error(`沒有 ${input.to} 這個員工`)
      const dueHours = Number(input.dueHours)
      const { id } = await core.createTask({
        createdBy: ctx.agentId, assignee: input.to, type: input.type ?? 'delegated', title: input.title, ...(Number.isFinite(dueHours) && dueHours > 0 ? { dueHours: Math.min(dueHours, 14 * 24) } : {}),
        payload: { detail: input.detail ?? null, from_task: ctx.taskId, ...(input.payload ?? {}) }, ref: input.ref, parentTaskId: ctx.taskId,
      })
      return { taskId: id, to: input.to }
    },
    summarize: (input) => `派給 ${input.to}：${input.title}`,
  })

  core.registerAction<{ view: string; limit?: number }, { view: string; rows: unknown[]; count: number }>('query_view', { ownerType: null,
    run: async (input) => {
      if (!o.readView) throw new Error('這個專案還沒接唯讀 view 的讀取方法')
      const view = String(input.view ?? '').toLowerCase()
      if (!/^[a-z][a-z0-9_]{2,62}$/.test(view)) throw new Error(`view 名稱不合法：${view}`)
      const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200)
      const rows = await o.readView(view, limit)
      return { view, rows: rows.slice(0, 20), count: rows.length }
    },
    summarize: (input) => `讀 ${input.view}`,
  })

  core.registerAction<{ text: string }, { ok: true }>('chat_task', { ownerType: null,
    run: async (input, ctx) => {
      const t = await core.store.getTask(ctx.taskId)
      if (!t) throw new Error('找不到任務')
      const p = (t.payload ?? {}) as Record<string, unknown>
      const chat = [...((p.chat as unknown[]) ?? []), { at: core.now().toISOString(), by: ctx.agentId, text: String(input.text ?? '').slice(0, 500) }].slice(-50)
      await core.store.updateTask(ctx.taskId, { payload: toJson({ ...p, chat }) })
      return { ok: true }
    },
    summarize: (input) => String(input.text ?? '').slice(0, 80),
  })

  core.registerAction<{ to: string; note?: string }, { taskId: string; to: string }>('reassign_task', { ownerType: null,
    run: async (input, ctx) => {
      if (!core.getRole(input.to)) throw new Error(`沒有 ${input.to} 這個員工`)
      const task = await inbox.loadTask(ctx.taskId)
      if (!task) throw new Error('找不到任務')
      await inbox.handTo(task, input.to, 'reassigned', { coo_note: input.note ?? null }, input.note)
      return { taskId: ctx.taskId, to: input.to }
    },
    summarize: (input) => `改派給 ${input.to}${input.note ? `：${input.note.slice(0, 60)}` : ''}`,
  })
}
