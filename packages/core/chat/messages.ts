/** chat（聊天軟體裡決定待確認）給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

export const M = defineMessages({
  help: {
    'zh-TW': '回覆待確認那則訊息：「同意」、「駁回 原因」、「退回 要改哪裡」；或打「同意 ABC123」。看詳情打「詳情 ABC123」。',
    en: 'Reply to the approval message with "approve", "reject <reason>" or "revise <what to change>"; or type "approve ABC123". For details type "detail ABC123".',
  },
  locked: { 'zh-TW': '錯太多次，1 小時後再試。', en: 'Too many wrong tries. Try again in 1 hour.' },
  badBindCode: { 'zh-TW': '綁定碼不對或過期了，到後台重新產一組。', en: 'That link code is wrong or expired. Make a new one in the admin page.' },
  bound: {
    'zh-TW': (v: { user: string }) => `綁定好了：之後這個帳號回覆待確認就算 ${v.user} 的決定。`,
    en: (v: { user: string }) => `Linked: from now on, approval replies from this account count as ${v.user}'s decision.`,
  },
  notBound: {
    'zh-TW': '這個聊天帳號還沒綁定決定人：到後台產綁定碼，再打「/bind 綁定碼」。',
    en: 'This chat account is not linked to a decider yet: make a link code in the admin page, then type "/bind <code>".',
  },
  whichOne: {
    'zh-TW': '是哪一件？請直接回覆那則待確認，或寫出編號（例：同意 ABC123）。',
    en: 'Which one? Reply directly to the approval message, or include its code (e.g. approve ABC123).',
  },
  handled: { 'zh-TW': (v: { code: string; status: string }) => `【${v.code}】已經處理過了（${v.status}）。`, en: (v: { code: string; status: string }) => `[${v.code}] was already handled (${v.status}).` },
  notFound: { 'zh-TW': (v: { code: string }) => `找不到待確認 ${v.code}。`, en: (v: { code: string }) => `No approval found for ${v.code}.` },
  detailHead: { 'zh-TW': (v: { code: string; title: string }) => `【待確認 ${v.code}】${v.title}`, en: (v: { code: string; title: string }) => `[Approval ${v.code}] ${v.title}` },
  detailBody: {
    'zh-TW': (v: { why: string; effect: string; scope: string; revertible: boolean }) => `為什麼：${v.why}\n同意後：${v.effect}\n範圍：${v.scope}\n可撤回：${v.revertible ? '可以' : '不行'}`,
    en: (v: { why: string; effect: string; scope: string; revertible: boolean }) => `Why: ${v.why}\nOnce approved: ${v.effect}\nScope: ${v.scope}\nCan undo: ${v.revertible ? 'yes' : 'no'}`,
  },
  detailCost: { 'zh-TW': (v: { cost: string }) => `預估金額：${v.cost}`, en: (v: { cost: string }) => `Estimated cost: ${v.cost}` },
  detailRun: { 'zh-TW': (v: { what: string }) => `實際會執行：${v.what}`, en: (v: { what: string }) => `What will actually run: ${v.what}` },
  detailExpires: { 'zh-TW': (v: { at: string }) => `到期：${v.at}`, en: (v: { at: string }) => `Expires: ${v.at}` },
  labelApprove: { 'zh-TW': '同意', en: 'Approved' },
  labelReject: { 'zh-TW': '駁回', en: 'Rejected' },
  labelRevise: { 'zh-TW': '退回', en: 'Sent back' },
  result: { 'zh-TW': (v: { label: string; code: string; msg: string }) => `【${v.label} ${v.code}】${v.msg}`, en: (v: { label: string; code: string; msg: string }) => `[${v.label} ${v.code}] ${v.msg}` },
  notDecider: { 'zh-TW': (v: { user: string }) => `${v.user} 不是這個專案的決定人`, en: (v: { user: string }) => `${v.user} is not a decider on this project` },
})
