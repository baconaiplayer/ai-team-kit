/** agentCore 給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type Code = { role: string; code: string }

export const M = defineMessages({
  approvalAsk: {
    'zh-TW': (v: { role: string; code: string; summary: string; ttl: string }) => `【待確認 ${v.code}】${v.role} 想做：${v.summary}\n回覆這則「同意」或「駁回 原因」（看詳情回「詳情」），或到「待確認」決定。${v.ttl}內有效。`,
    en: (v: { role: string; code: string; summary: string; ttl: string }) => `[Approval ${v.code}] ${v.role} wants to: ${v.summary}\nReply "approve" or "reject <reason>" to this message (reply "detail" to see exactly what will run), or decide in Approvals. Valid for ${v.ttl}.`,
  },
  ttlDays: { 'zh-TW': (v: { n: number }) => `${v.n} 天`, en: (v: { n: number }) => `${v.n} day${v.n === 1 ? '' : 's'}` },
  ttlHours: { 'zh-TW': (v: { n: number }) => `${v.n} 小時`, en: (v: { n: number }) => `${v.n} hour${v.n === 1 ? '' : 's'}` },
  doneNotice: {
    'zh-TW': (v: { role: string; id: number; summary: string; revertible: boolean }) => `【已做 #${v.id}】${v.role}：${v.summary}${v.revertible ? `\n要撤回就回「撤回 ${v.id}」。` : ''}`,
    en: (v: { role: string; id: number; summary: string; revertible: boolean }) => `[Done #${v.id}] ${v.role}: ${v.summary}${v.revertible ? `\nTo undo, reply "revert ${v.id}".` : ''}`,
  },
  failedNotice: {
    'zh-TW': (v: { role: string; id: number; summary: string; error: string }) => `【失敗 #${v.id}】${v.role}：${v.summary}\n${v.error}`,
    en: (v: { role: string; id: number; summary: string; error: string }) => `[Failed #${v.id}] ${v.role}: ${v.summary}\n${v.error}`,
  },
  approvedNotice: {
    'zh-TW': (v: Code & { summary: string; id: number }) => `【已同意 ${v.code}】${v.role}：${v.summary}（#${v.id}）`,
    en: (v: Code & { summary: string; id: number }) => `[Approved ${v.code}] ${v.role}: ${v.summary} (#${v.id})`,
  },
  approveFailedNotice: {
    'zh-TW': (v: Code & { error: string }) => `【同意了但執行失敗 ${v.code}】${v.role}：${v.error}`,
    en: (v: Code & { error: string }) => `[Approved but failed ${v.code}] ${v.role}: ${v.error}`,
  },
  rejectedNotice: {
    'zh-TW': (v: Code & { summary: string; reason?: string }) => `【已駁回 ${v.code}】${v.role}：${v.summary}${v.reason ? `（${v.reason}）` : ''}`,
    en: (v: Code & { summary: string; reason?: string }) => `[Rejected ${v.code}] ${v.role}: ${v.summary}${v.reason ? ` (${v.reason})` : ''}`,
  },
  taskApproved: { 'zh-TW': (v: { summary: string }) => `決定人同意後執行：${v.summary}`, en: (v: { summary: string }) => `Ran after the decider approved: ${v.summary}` },
  taskRejected: {
    'zh-TW': (v: { summary: string; reason?: string }) => `決定人駁回：${v.summary}${v.reason ? `（${v.reason}）` : ''}`,
    en: (v: { summary: string; reason?: string }) => `Rejected by the decider: ${v.summary}${v.reason ? ` (${v.reason})` : ''}`,
  },
  approveCrash: {
    'zh-TW': (v: { error: string }) => `同意後執行或寫紀錄出錯（動作可能已經做了一部分，請確認）：${v.error}`,
    en: (v: { error: string }) => `Something went wrong running or recording this after approval (the action may be partly done, please check): ${v.error}`,
  },
  approveStale: {
    'zh-TW': (v: { at: string }) => `決定人同意了，但 ${v.at} 之後一直沒有執行紀錄（執行中斷），沒有做成`,
    en: (v: { at: string }) => `The decider approved, but there has been no run record since ${v.at} (the run was interrupted), so it was not done`,
  },
  revertable: { 'zh-TW': (v: { label: string }) => `可撤回：${v.label}`, en: (v: { label: string }) => `Can undo: ${v.label}` },
  notOwnerType: {
    'zh-TW': (v: { label: string; types: readonly string[] }) => `「${v.label}」不屬於要老闆授權的事（${v.types.join('、')}），由團隊自己處理`,
    en: (v: { label: string; types: readonly string[] }) => `"${v.label}" is not something the owner must authorize (${v.types.join(', ')}); the team handles it`,
  },
  notDecider: { 'zh-TW': (v: { by: string }) => `${v.by} 不是這個專案的決定人`, en: (v: { by: string }) => `${v.by} is not a decider on this project` },
  overrideNotDecider: { 'zh-TW': (v: { by: string }) => `ownerOverride：${v.by} 不是這個專案的決定人`, en: (v: { by: string }) => `ownerOverride: ${v.by} is not a decider on this project` },
  capDone: { 'zh-TW': (v: { n: number | null }) => `今天已做 ${v.n} 次`, en: (v: { n: number | null }) => `already done ${v.n} times today` },
  capRecorded: { 'zh-TW': (v: { n: number | null }) => `今天已記 ${v.n} 次`, en: (v: { n: number | null }) => `already recorded ${v.n} times today` },
  needCost: { 'zh-TW': '花錢的動作要給預估金額（estimatedCost，大於 0）', en: 'Actions that spend money need an estimated cost (estimatedCost, above 0)' },
  needCostFollow: { 'zh-TW': '花錢的後續動作要給預估金額', en: 'Follow-up actions that spend money need an estimated cost' },
  needCostApproval: { 'zh-TW': '這件沒有預估金額，不能從預算預留；請員工帶預估金額重送', en: 'This has no estimated cost, so nothing can be reserved from the budget; ask the agent to resend it with an estimate' },
  budgetZero: { 'zh-TW': '本月預算 0', en: 'Budget this month is 0' },
  budgetOver: {
    'zh-TW': (v: { budget: number; spent: number; est: number }) => `本月預算 ${v.budget}、已花 ${v.spent}、這次要 ${v.est}`,
    en: (v: { budget: number; spent: number; est: number }) => `Budget this month ${v.budget}, spent ${v.spent}, this needs ${v.est}`,
  },
  budgetOverApproval: {
    'zh-TW': (v: { budget: number; spent: number; est: number }) => `本月預算 ${v.budget}、已花 ${v.spent}、這件要 ${v.est}`,
    en: (v: { budget: number; spent: number; est: number }) => `Budget this month ${v.budget}, spent ${v.spent}, this one needs ${v.est}`,
  },
  budgetReserve: { 'zh-TW': (v: { est: number }) => `本月預算不夠預留 ${v.est}`, en: (v: { est: number }) => `Not enough budget left this month to reserve ${v.est}` },
  toolNotListed: { 'zh-TW': 'tools 沒列這個動作', en: 'this action is not in tools' },
  statusIs: { 'zh-TW': (v: { status: string }) => `狀態是 ${v.status}`, en: (v: { status: string }) => `status is ${v.status}` },
  noHandler: { 'zh-TW': '沒有登記 handler', en: 'no handler registered' },
  noRevert: { 'zh-TW': '這個動作沒有撤回方法', en: 'this action has no way to undo' },
  alreadyReverted: { 'zh-TW': '已經有人撤回了', en: 'someone already undid it' },
  aggregateRace: { 'zh-TW': '彙總列一直被別場搶先改，這場沒加進去', en: 'the summary row kept being updated by another run; this run was not added' },
  aggregateMissing: { 'zh-TW': '讀彙總列失敗：not found', en: 'failed to read the summary row: not found' },
  needOwnerType: {
    'zh-TW': (v: { name: string; types: readonly string[] }) => `registerAction(${v.name})：要宣告 ownerType（屬於 ${v.types.join('／')} 的哪一種，不屬於就寫 null），或標 costs: true`,
    en: (v: { name: string; types: readonly string[] }) => `registerAction(${v.name}): declare ownerType (which of ${v.types.join(' / ')} it is, or null if none), or mark costs: true`,
  },
  // registry.ts
  badActionName: {
    'zh-TW': (v: { where: string; name: string }) => `${v.where}：動作名只能小寫英數與底線（${v.name}）`,
    en: (v: { where: string; name: string }) => `${v.where}: action names may only use lowercase letters, digits and underscores (${v.name})`,
  },
  badAgentId: { 'zh-TW': (v: { id: string }) => `agent id 只能小寫英數與底線：${v.id}`, en: (v: { id: string }) => `agent id may only use lowercase letters, digits and underscores: ${v.id}` },
  reservedAgentId: { 'zh-TW': (v: { id: string }) => `agent id 不能叫 ${v.id}`, en: (v: { id: string }) => `agent id cannot be ${v.id}` },
  noFlagKey: { 'zh-TW': (v: { id: string }) => `agent ${v.id} 缺 flagKey`, en: (v: { id: string }) => `agent ${v.id} is missing flagKey` },
  whereTools: { 'zh-TW': (v: { id: string }) => `agent ${v.id} 的工具`, en: (v: { id: string }) => `agent ${v.id} tools` },
  whereRedLines: { 'zh-TW': (v: { id: string }) => `agent ${v.id} 的紅線`, en: (v: { id: string }) => `agent ${v.id} red lines` },
  whereCaps: { 'zh-TW': (v: { id: string }) => `agent ${v.id} 的每日上限`, en: (v: { id: string }) => `agent ${v.id} daily caps` },
  badLevel: {
    'zh-TW': (v: { id: string; name: string; level: string }) => `agent ${v.id} 的工具 ${v.name} 等級不對：${v.level}`,
    en: (v: { id: string; name: string; level: string }) => `agent ${v.id} tool ${v.name} has an invalid level: ${v.level}`,
  },
  badCap: {
    'zh-TW': (v: { id: string; name: string }) => `agent ${v.id} 的每日上限 ${v.name} 要是非負整數`,
    en: (v: { id: string; name: string }) => `agent ${v.id} daily cap ${v.name} must be a non-negative integer`,
  },
  badBudget: { 'zh-TW': (v: { id: string }) => `agent ${v.id} 的 budgetMonth 要是非負數`, en: (v: { id: string }) => `agent ${v.id} budgetMonth must be a non-negative number` },
  needRun: { 'zh-TW': (v: { name: string }) => `registerAction(${v.name})：要有 run`, en: (v: { name: string }) => `registerAction(${v.name}): run is required` },
  badOwnerType: { 'zh-TW': (v: { name: string }) => `registerAction(${v.name})：ownerType 要是授權種類或 null`, en: (v: { name: string }) => `registerAction(${v.name}): ownerType must be an authority kind or null` },
  // agentsSync.ts
  noDefaultRole: { 'zh-TW': (v: { f: string }) => `${v.f} 沒有 export default 職位說明書`, en: (v: { f: string }) => `${v.f} has no default-exported job description` },
  dupAgentId: { 'zh-TW': (v: { id: string }) => `員工 id 重複：${v.id}`, en: (v: { id: string }) => `duplicate agent id: ${v.id}` },
  noRolesToSync: { 'zh-TW': '沒有職位說明書可同步（給 roles 或 dir）', en: 'no job descriptions to sync (pass roles or dir)' },
})
