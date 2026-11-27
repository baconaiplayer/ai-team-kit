/** owner（待確認、決定）給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

export const M = defineMessages({
  missTitle: { 'zh-TW': '要做什麼（title）', en: 'what to do (title)' },
  missWhy: { 'zh-TW': '為什麼（why）', en: 'why (why)' },
  missEffect: { 'zh-TW': '同意後會發生什麼（effect）', en: 'what happens once approved (effect)' },
  missScope: { 'zh-TW': '影響範圍（scope）', en: 'what it affects (scope)' },
  missRevertible: { 'zh-TW': '可否撤回（revertible）', en: 'whether it can be undone (revertible)' },
  revise: {
    'zh-TW': (v: { missing: string[] }) => `退回重寫：待確認要寫成決定人看得懂的白話，缺「${v.missing.join('、')}」。請用一般中文寫清楚，不要只放代號。`,
    en: (v: { missing: string[] }) => `Sent back for a rewrite: approvals must be in plain words the decider understands; missing "${v.missing.join('", "')}". Write it out in plain English, not just codes.`,
  },
  fbTitle: { 'zh-TW': (v: { role: string; label: string }) => `${v.role}想做：${v.label}`, en: (v: { role: string; label: string }) => `${v.role} wants to: ${v.label}` },
  fbWhy: { 'zh-TW': (v: { role: string; s: string }) => `${v.role}處理工作時要做這一步：${v.s}`, en: (v: { role: string; s: string }) => `${v.role} needs this step to get the work done: ${v.s}` },
  fbEffect: {
    'zh-TW': (v: { role: string; label: string }) => `同意後由${v.role}照這份內容執行一次「${v.label}」；不同意就不做。`,
    en: (v: { role: string; label: string }) => `Once approved, ${v.role} runs "${v.label}" once exactly as written here; if not, nothing happens.`,
  },
  fbScope: { 'zh-TW': (v: { s: string }) => `「${v.s}」這一件`, en: (v: { s: string }) => `Just this one item: "${v.s}"` },
  noteSep: { 'zh-TW': '；', en: '; ' },
  // decide()
  onlyDecider: { 'zh-TW': '只有決定人可以決定', en: 'Only a decider can decide' },
  reviseNeedsNote: { 'zh-TW': '退回修改要寫哪裡要改', en: 'To send it back, say what needs to change' },
  notFoundOrPlain: { 'zh-TW': '找不到這件待確認，或它沒有白話說明', en: 'Approval not found, or it has no plain-words description' },
  executed: { 'zh-TW': '已執行', en: 'Done' },
  approveFailed: { 'zh-TW': (v: { error: string }) => `同意了，但執行失敗：${v.error}`, en: (v: { error: string }) => `Approved, but it failed to run: ${v.error}` },
  expired: { 'zh-TW': '這件已經過期，請員工重送', en: 'This has expired; ask the agent to send it again' },
  notPending: { 'zh-TW': (v: { s: string }) => `這件已經處理過了（${v.s}）`, en: (v: { s: string }) => `This was already handled (${v.s})` },
  notFound: { 'zh-TW': '找不到這件待確認', en: 'Approval not found' },
  blocked: {
    'zh-TW': (v: { reason: string; detail?: string }) => `沒有執行：${v.reason}${v.detail ? `（${v.detail}）` : ''}`,
    en: (v: { reason: string; detail?: string }) => `Not run: ${v.reason}${v.detail ? ` (${v.detail})` : ''}`,
  },
  notRun: { 'zh-TW': (v: { s: string }) => `沒有執行（${v.s}）`, en: (v: { s: string }) => `Not run (${v.s})` },
  reviseReason: { 'zh-TW': (v: { reason: string }) => `退回修改：${v.reason}`, en: (v: { reason: string }) => `Sent back for changes: ${v.reason}` },
  notRejected: {
    'zh-TW': (v: { revise: boolean; s: string }) => `沒有${v.revise ? '退回' : '駁回'}（${v.s}）`,
    en: (v: { revise: boolean; s: string }) => `Not ${v.revise ? 'sent back' : 'rejected'} (${v.s})`,
  },
  rejected: { 'zh-TW': '已駁回，不會執行', en: 'Rejected; it will not run' },
  sentBack: { 'zh-TW': '已退回給員工，改完會再送', en: 'Sent back to the agent; they will resend it once fixed' },
})
