/** 收件匣給人看（與給 AI 看）的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type S = string
const det = (d?: S | null) => (d ? `（${d}）` : '')
const detEn = (d?: S | null) => (d ? ` (${d})` : '')

export const M = defineMessages({
  // ── 共用 ──
  unknown: { 'zh-TW': '未知', en: 'unknown' },
  listSep: { 'zh-TW': '、', en: ', ' },
  noSuchAgent: { 'zh-TW': (v: { id: S }) => `沒有 ${v.id} 這個員工`, en: (v: { id: S }) => `There is no agent called ${v.id}` },
  noSuchAgentShort: { 'zh-TW': '沒有這個員工', en: 'No such agent' },
  taskNotFound: { 'zh-TW': '找不到任務', en: 'Task not found' },
  checkerError: { 'zh-TW': (v: { e: S }) => `檢查器出錯：${v.e}`, en: (v: { e: S }) => `Checker error: ${v.e}` },

  // ── 本機開發 ──
  localDevQueued: {
    'zh-TW': (v: { tool: S }) => `排進本機開發：「${v.tool}」，寫好、推版上線後自動接回`,
    en: (v: { tool: S }) => `Queued for the local dev worker: "${v.tool}". It comes back automatically once written and deployed.`,
  },
  localDevLive: {
    'zh-TW': (v: { tool: S; who: S }) => `技術長在本機寫好「${v.tool}」並已上線，交回${v.who}`,
    en: (v: { tool: S; who: S }) => `The CTO built "${v.tool}" on the local dev worker and it is live; handed back to ${v.who}`,
  },
  localDevGaveUpTool: {
    'zh-TW': (v: { tool: S; n: number; reason: S; who: S }) => `技術長在本機試寫「${v.tool}」${v.n} 次沒寫成（${v.reason}），交回${v.who}改做法`,
    en: (v: { tool: S; n: number; reason: S; who: S }) => `The CTO tried to build "${v.tool}" on the local dev worker ${v.n} times without success (${v.reason}); handed back to ${v.who} to try another way`,
  },
  localDevGaveUpErr: {
    'zh-TW': (v: { n: number; reason: S }) => `本機試了 ${v.n} 次沒做成：${v.reason}`,
    en: (v: { n: number; reason: S }) => `The local dev worker tried ${v.n} times without success: ${v.reason}`,
  },
  localDevGaveUpResult: { 'zh-TW': (v: { reason: S }) => `本機沒做成：${v.reason}`, en: (v: { reason: S }) => `Local dev worker could not do it: ${v.reason}` },

  // ── 處理器脈絡 ──
  needOwner: { 'zh-TW': (v: { why: S }) => `團隊做不了，要老闆處理：${v.why}`, en: (v: { why: S }) => `The team can't do this; the owner needs to handle it: ${v.why}` },
  toolRequested: { 'zh-TW': '缺工具，派技術長補', en: 'Missing a tool; asked the CTO to build it' },
  cooReassigned: { 'zh-TW': '營運長改派', en: 'Reassigned by the COO' },
  awaitingWith: { 'zh-TW': (v: { code: S; s: S }) => `送決定人 ${v.code}：${v.s}`, en: (v: { code: S; s: S }) => `Sent to the decider ${v.code}: ${v.s}` },
  awaiting: { 'zh-TW': (v: { code: S }) => `送決定人 ${v.code}`, en: (v: { code: S }) => `Sent to the decider ${v.code}` },
  ownerPrefixEsc: {
    'zh-TW': (v: { role: S; s: S; rest: S }) => `${v.role}要做「${v.s}」但${v.rest}`,
    en: (v: { role: S; s: S; rest: S }) => `${v.role} wants to do "${v.s}" but: ${v.rest}`,
  },
  redLineEsc: {
    'zh-TW': (v: { role: S; task: S; label: S; s: S }) => `${v.role}的任務「${v.task}」需要做「${v.label}」，這是紅線（只有老闆能做）。${v.s}同意＝老闆知道並自己處理。`,
    en: (v: { role: S; task: S; label: S; s: S }) => `${v.role}'s task "${v.task}" needs "${v.label}", which is a red line (only the owner can do it). ${v.s ? `${v.s} ` : ''}Approve = the owner is aware and handles it personally.`,
  },
  l0Esc: {
    'zh-TW': (v: { role: S; task: S; label: S; s: S }) => `${v.role}的任務「${v.task}」需要做「${v.label}」（只有老闆能做）：${v.s}。同意＝照這份參數由${v.role}執行一次。`,
    en: (v: { role: S; task: S; label: S; s: S }) => `${v.role}'s task "${v.task}" needs "${v.label}" (only the owner can do it): ${v.s}. Approve = ${v.role} runs it once with exactly these parameters.`,
  },
  notInJob: { 'zh-TW': (v: { action: S }) => `說明書沒列 ${v.action}`, en: (v: { action: S }) => `${v.action} is not in the job description` },
  unknownActionNeed: {
    'zh-TW': (v: { task: S; action: S; s: S }) => `任務「${v.task}」要用 ${v.action}：${v.s}`,
    en: (v: { task: S; action: S; s: S }) => `Task "${v.task}" needs ${v.action}: ${v.s}`,
  },
  toolMissingSum: { 'zh-TW': (v: { tool: S }) => `缺工具「${v.tool}」，派技術長補`, en: (v: { tool: S }) => `Missing tool "${v.tool}"; asked the CTO to build it` },
  wantsTo: { 'zh-TW': (v: { role: S; label: S }) => `${v.role}要做「${v.label}」`, en: (v: { role: S; label: S }) => `${v.role} wants to do "${v.label}"` },
  budgetWish: {
    'zh-TW': (v: { s: S }) => `要花錢、本月預算不夠，已記進預算願望清單：${v.s}`,
    en: (v: { s: S }) => `This costs money and this month's budget is not enough; added to the budget wishlist: ${v.s}`,
  },
  blocked: {
    'zh-TW': (v: { action: S; reason: S; detail?: S | null }) => `${v.action} 被擋：${v.reason}${det(v.detail)}`,
    en: (v: { action: S; reason: S; detail?: S | null }) => `${v.action} was blocked: ${v.reason}${detEn(v.detail)}`,
  },
  rerouteTitle: { 'zh-TW': (v: { label: S; task: S }) => `${v.label}：${v.task}`, en: (v: { label: S; task: S }) => `${v.label}: ${v.task}` },
  rerouteDetail: {
    'zh-TW': (v: { why: S; json: S }) => `${v.why}\n照這份參數做：${v.json}`,
    en: (v: { why: S; json: S }) => `${v.why}\nDo it with these parameters: ${v.json}`,
  },
  rerouteNeed: {
    'zh-TW': (v: { task: S; label: S; why: S; roleId: S }) => `任務「${v.task}」要做「${v.label}」（${v.why}）。這件不屬於要老闆授權的事，但目前沒有員工能自己做，需要一個讓 ${v.roleId} 能直接做的工具或放權。`,
    en: (v: { task: S; label: S; why: S; roleId: S }) => `Task "${v.task}" needs "${v.label}" (${v.why}). This does not need the owner's approval, but no agent can do it right now; we need a tool (or a permission change) that lets ${v.roleId} do it directly.`,
  },
  rerouteSum: {
    'zh-TW': (v: { label: S }) => `「${v.label}」不用問老闆但沒人做得到，派技術長補工具`,
    en: (v: { label: S }) => `"${v.label}" doesn't need the owner but nobody can do it; asked the CTO for a tool`,
  },
  decTitle: { 'zh-TW': (v: { role: S; label: S }) => `${v.role}想做：${v.label}`, en: (v: { role: S; label: S }) => `${v.role} wants to: ${v.label}` },
  decWhy: {
    'zh-TW': (v: { role: S; task: S; proposal: S }) => `${v.role}在處理任務「${v.task}」，這一步只有老闆能決定。${v.proposal}`,
    en: (v: { role: S; task: S; proposal: S }) => `${v.role} is working on task "${v.task}" and only the owner can decide this step. ${v.proposal}`,
  },
  decEffect: {
    'zh-TW': (v: { role: S; label: S }) => `同意後由${v.role}照提案內容執行一次「${v.label}」。`,
    en: (v: { role: S; label: S }) => `If approved, ${v.role} runs "${v.label}" once, exactly as proposed.`,
  },
  decScope: { 'zh-TW': (v: { task: S }) => `任務「${v.task}」相關的範圍`, en: (v: { task: S }) => `Whatever task "${v.task}" covers` },
  escalateDirect: { 'zh-TW': '送決定人的提案直接通過（等級被調過）', en: 'The proposal went straight through (its level was changed)' },
  escalateBlocked: {
    'zh-TW': (v: { reason: S; detail?: S | null }) => `送決定人被擋：${v.reason}${det(v.detail)}`,
    en: (v: { reason: S; detail?: S | null }) => `Sending to the decider was blocked: ${v.reason}${detEn(v.detail)}`,
  },
  nothingDefault: { 'zh-TW': '沒有實際發出或建出東西', en: 'nothing was actually sent or created' },
  fitNeed: {
    'zh-TW': (v: { task: S; s: S; action: S; why: S }) => `任務「${v.task}」要做到「${v.s}」。現在用 ${v.action} 做了但沒有實際效果（${v.why}），需要一個真的能做到這件事的工具。`,
    en: (v: { task: S; s: S; action: S; why: S }) => `Task "${v.task}" needs to achieve "${v.s}". Running ${v.action} had no real effect (${v.why}); we need a tool that can actually do this.`,
  },
  fitSum: {
    'zh-TW': (v: { s: S; why: S }) => `「${v.s}」現有工具做不到（${v.why}），派技術長補工具`,
    en: (v: { s: S; why: S }) => `"${v.s}" can't be done with current tools (${v.why}); asked the CTO for a tool`,
  },
  hopsChat: {
    'zh-TW': (v: { role: S; task: S; n: number; to: S; title: S }) => `${v.role}的任務「${v.task}」轉了 ${v.n} 手還做不完（想再交給 ${v.to}：${v.title}）`,
    en: (v: { role: S; task: S; n: number; to: S; title: S }) => `${v.role}'s task "${v.task}" has been passed on ${v.n} times and still isn't done (wanted to hand it to ${v.to}: ${v.title})`,
  },
  hopsRejected: {
    'zh-TW': (v: { role: S; task: S; n: number }) => `${v.role}的任務「${v.task}」轉了 ${v.n} 手還做不完，技術長也補不了工具。請老闆決定怎麼處理。`,
    en: (v: { role: S; task: S; n: number }) => `${v.role}'s task "${v.task}" has been passed on ${v.n} times and still isn't done, and the CTO can't build a tool for it. Owner, please decide what to do.`,
  },
  hopsNeed: {
    'zh-TW': (v: { task: S; n: number; to: S; title: S; roleId: S }) => `任務「${v.task}」轉了 ${v.n} 手還是沒人做得到（最後想交給 ${v.to}：${v.title}）。需要一個讓 ${v.roleId} 自己就能把這件做完的工具。`,
    en: (v: { task: S; n: number; to: S; title: S; roleId: S }) => `Task "${v.task}" has been passed on ${v.n} times and nobody can do it (last wanted to hand it to ${v.to}: ${v.title}). We need a tool that lets ${v.roleId} finish it alone.`,
  },
  hopsSum: { 'zh-TW': (v: { task: S }) => `「${v.task}」轉手太多次，派技術長補工具`, en: (v: { task: S }) => `"${v.task}" was passed on too many times; asked the CTO for a tool` },
  noDelegateChat: {
    'zh-TW': (v: { role: S; to: S; title: S }) => `${v.role}要交給 ${v.to} 才能做：${v.title}。`,
    en: (v: { role: S; to: S; title: S }) => `${v.role} would need to hand this to ${v.to}: ${v.title}.`,
  },
  delegatedTo: { 'zh-TW': (v: { to: S; title: S }) => `派給 ${v.to}：${v.title}`, en: (v: { to: S; title: S }) => `Assigned to ${v.to}: ${v.title}` },
  closeNoKids: { 'zh-TW': '沒有子任務不能直接收尾', en: 'Cannot close without subtasks' },
  closeSum: {
    'zh-TW': (v: { s: S; kids: S }) => `依子任務結果收尾：${v.s}（子任務：${v.kids}）`,
    en: (v: { s: S; kids: S }) => `Closed based on subtask results: ${v.s} (subtasks: ${v.kids})`,
  },
  kidsSep: { 'zh-TW': '；', en: '; ' },
  gapChat: { 'zh-TW': (v: { role: S; tool: S; need: S }) => `${v.role}缺工具「${v.tool}」：${v.need}。`, en: (v: { role: S; tool: S; need: S }) => `${v.role} is missing tool "${v.tool}": ${v.need}.` },
  gapRejected: {
    'zh-TW': (v: { role: S; task: S; tool: S; need: S }) => `${v.role}的任務「${v.task}」缺工具「${v.tool}」，技術長補不了。${v.need}。請老闆決定怎麼處理。`,
    en: (v: { role: S; task: S; tool: S; need: S }) => `${v.role}'s task "${v.task}" is missing tool "${v.tool}" and the CTO can't build it. ${v.need}. Owner, please decide what to do.`,
  },
  kidsHint: {
    'zh-TW': '之前拆出去的子任務已經回來了（內容的 children）：用它們的結果把這張做完；不要再派給同一個人，做不到就 gap 或 owner。',
    en: 'The subtasks you split off earlier are back (see children in the content): use their results to finish this task; do not assign it to the same person again. If you cannot, use gap or owner.',
  },
  aiCapRetry: { 'zh-TW': (v: { r: S }) => `AI 額度：${v.r}，等額度恢復再做`, en: (v: { r: S }) => `AI quota: ${v.r}; will retry once the quota resets` },
  planFailedWith: { 'zh-TW': (v: { e: S }) => `規劃不出來：${v.e}`, en: (v: { e: S }) => `Could not make a plan: ${v.e}` },
  planFailed: { 'zh-TW': '規劃不出來', en: 'Could not make a plan' },
  checkRetryNote: {
    'zh-TW': (v: { p: S }) => `你上一次要發出的內容沒通過檢查：${v.p}。照現況改寫後再送。`,
    en: (v: { p: S }) => `What you tried to send last time failed the check: ${v.p}. Rewrite it to match reality and send again.`,
  },
  checkBlockedSum: {
    'zh-TW': (v: { p: S }) => `沒發出：內容兩次都沒通過檢查（${v.p}）`,
    en: (v: { p: S }) => `Not sent: the content failed the check twice (${v.p})`,
  },
  handlerKey: {
    'zh-TW': (v: { key: S }) => `處理器的鍵要是「員工:類型」或「*:類型」：${v.key}`,
    en: (v: { key: S }) => `Handler key must be "agent:type" or "*:type": ${v.key}`,
  },
  agentOff: {
    'zh-TW': (v: { role: S }) => `${v.role}的總開關關著，逾期後營運長接手`,
    en: (v: { role: S }) => `${v.role}'s main flag is off; the COO takes over once it is overdue`,
  },
  needsOwnerTitle: { 'zh-TW': (v: { title: S }) => `任務要老闆處理：${v.title}`, en: (v: { title: S }) => `Task needs the owner: ${v.title}` },

  // ── 巡查 ──
  autoCloseNote: {
    'zh-TW': '自動處理：決定人的清單看不到（沒有白話三段）或不屬於要老闆授權的事，改由團隊自己處理',
    en: 'Handled automatically: not visible in the decider\'s list (missing the plain-language summary) or not something that needs the owner\'s approval; the team handles it instead',
  },
  noTaskToTake: { 'zh-TW': '沒有任務可接', en: 'No task to pick up' },
  stExpired: { 'zh-TW': '過期', en: 'expired' },
  stNone: { 'zh-TW': '沒有待確認', en: 'no approval' },
  unstuckSum: { 'zh-TW': (v: { st: S }) => `待確認已經結束（${v.st}），這張結案`, en: (v: { st: S }) => `The approval has ended (${v.st}); closing this task` },
  unstuckLog: { 'zh-TW': '任務卡在等決定人但已經沒有待確認', en: 'Task was stuck waiting for the decider but there is no pending approval' },
  unsettledTitle: { 'zh-TW': (v: { s: S }) => `同意了但沒有執行：${v.s}`, en: (v: { s: S }) => `Approved but never ran: ${v.s}` },
  unsettledBody: {
    'zh-TW': (v: { code: S; at: S; by: S }) => `待確認 ${v.code} 在 ${v.at} 由 ${v.by} 同意，之後執行中斷、沒有做成。任務已標失敗，要的話請員工重送。`,
    en: (v: { code: S; at: S; by: S }) => `Approval ${v.code} was approved by ${v.by} at ${v.at}, but the run was interrupted and did not finish. The task is marked failed; ask the agent to resend it if you still want it.`,
  },
  runFailed: { 'zh-TW': '執行失敗', en: 'Run failed' },
  cooFailedEsc: {
    'zh-TW': (v: { title: S; err: S }) => `任務「${v.title}」營運長接手後還是失敗：${v.err}。請老闆決定。`,
    en: (v: { title: S; err: S }) => `Task "${v.title}" still failed after the COO took over: ${v.err}. Owner, please decide.`,
  },
  cooOverdueEsc: {
    'zh-TW': (v: { title: S; last?: S | null }) => `任務「${v.title}」營運長也沒在期限內做完。${v.last ? `最後的狀況：${v.last}。` : ''}請老闆決定。`,
    en: (v: { title: S; last?: S | null }) => `Task "${v.title}" was not finished on time even by the COO. ${v.last ? `Last status: ${v.last}. ` : ''}Owner, please decide.`,
  },
  cooMaxEsc: {
    'zh-TW': (v: { title: S; n: number; err: S }) => `任務「${v.title}」營運長試了 ${v.n} 次還是做不完，最後的錯誤：${v.err}。請老闆決定怎麼處理。`,
    en: (v: { title: S; n: number; err: S }) => `The COO tried task "${v.title}" ${v.n} times and still couldn't finish it. Last error: ${v.err}. Owner, please decide what to do.`,
  },
  toolRejectedNote: { 'zh-TW': (v: { tool: S }) => `技術長補不了「${v.tool}」`, en: (v: { tool: S }) => `The CTO can't build "${v.tool}"` },
  toolReadyNote: { 'zh-TW': (v: { tool: S }) => `技術長補好「${v.tool}」`, en: (v: { tool: S }) => `The CTO built "${v.tool}"` },
  waitDeployNote: { 'zh-TW': (v: { tool: S }) => `「${v.tool}」寫好了等上線，上線後自動回來`, en: (v: { tool: S }) => `"${v.tool}" is written and waiting to go live; the task comes back automatically then` },
  toolLiveNote: { 'zh-TW': (v: { tool: S }) => `「${v.tool}」上線了`, en: (v: { tool: S }) => `"${v.tool}" is live` },
  childDoneNote: { 'zh-TW': (v: { n: number }) => `子任務做完 ${v.n} 張，回來接著做`, en: (v: { n: number }) => `${v.n} subtask${v.n === 1 ? '' : 's'} done; back to continue` },

  // ── 規則型處理器 ──
  toolExists: { 'zh-TW': (v: { tool: S; who: S }) => `工具「${v.tool}」已經有了，交回 ${v.who}`, en: (v: { tool: S; who: S }) => `Tool "${v.tool}" already exists; handed back to ${v.who}` },
  viewBuilt: { 'zh-TW': (v: { tool: S; who: S }) => `技術長建好唯讀 view「${v.tool}」，交回 ${v.who}`, en: (v: { tool: S; who: S }) => `The CTO built read-only view "${v.tool}"; handed back to ${v.who}` },
  toolToDev: {
    'zh-TW': (v: { tool: S; who: S }) => `「${v.tool}」要寫程式，排進技術長的本機開發（寫好、上線後交回${v.who}）`,
    en: (v: { tool: S; who: S }) => `"${v.tool}" needs code; queued for the CTO's local dev worker (handed back to ${v.who} once written and live)`,
  },
  toolUnavailableResult: {
    'zh-TW': (v: { tool: S; gaveUp: boolean; who: S }) => `「${v.tool}」要寫程式，本機開發${v.gaveUp ? '試了沒寫成' : '沒開'}，補不了；交回${v.who}改用現有工具做`,
    en: (v: { tool: S; gaveUp: boolean; who: S }) => `"${v.tool}" needs code but the local dev worker ${v.gaveUp ? 'tried and failed' : 'is off'}, so it can't be built; handed back to ${v.who} to use existing tools`,
  },
  toolUnavailableSum: {
    'zh-TW': (v: { tool: S; who: S }) => `「${v.tool}」補不了（本機開發不可用），交回${v.who}改做法`,
    en: (v: { tool: S; who: S }) => `"${v.tool}" can't be built (local dev worker unavailable); handed back to ${v.who} to try another way`,
  },
  resendNote: { 'zh-TW': (v: { code: S }) => `上一筆 ${v.code} 過期，重送`, en: (v: { code: S }) => `Previous approval ${v.code} expired; resending` },
  resendSummary: { 'zh-TW': (v: { s: S }) => `（再送一次）${v.s}`, en: (v: { s: S }) => `(resent) ${v.s}` },
  resendAwait: { 'zh-TW': (v: { code: S }) => `待確認過期，重送 ${v.code}`, en: (v: { code: S }) => `Approval expired; resent as ${v.code}` },
  resendDone: { 'zh-TW': '重送時直接做完（等級被調過）', en: 'Done directly on resend (its level was changed)' },
  resendBlocked: { 'zh-TW': (v: { r: S }) => `重送被擋：${v.r}`, en: (v: { r: S }) => `Resend was blocked: ${v.r}` },
  overdue: { 'zh-TW': '逾期', en: 'overdue' },
  none: { 'zh-TW': '沒有', en: 'none' },
  takeoverMax: {
    'zh-TW': (v: { title: S; n: number; last: S }) => `任務「${v.title}」已經被營運長接手 ${v.n} 次還沒做完，最後的狀況：${v.last}。請老闆決定怎麼處理。`,
    en: (v: { title: S; n: number; last: S }) => `The COO has taken over task "${v.title}" ${v.n} times and it still isn't done. Last status: ${v.last}. Owner, please decide what to do.`,
  },
  takeoverExtra: {
    'zh-TW': (v: { from: S; fromTitle: S; failed: boolean; err: S }) => `這張任務原本給 ${v.from}（${v.fromTitle}），因為「${v.failed ? '連續失敗' : '逾期沒做完'}」交給你（營運長）。最後的錯誤：${v.err}。你可以：改派給做得到的員工（act reassign_task）、拆小（delegate）、送決定人（owner，只限授權種類）、或缺工具（gap）。`,
    en: (v: { from: S; fromTitle: S; failed: boolean; err: S }) => `This task was originally assigned to ${v.from} (${v.fromTitle}) and came to you (COO) because it ${v.failed ? 'failed repeatedly' : 'went overdue'}. Last error: ${v.err}. You can: reassign it to an agent who can do it (act reassign_task), split it (delegate), send it to the decider (owner, owner-authority kinds only), or report a missing tool (gap).`,
  },
  takeoverNoPlan: {
    'zh-TW': (v: { title: S; from: S; failed: boolean; e: S }) => `任務「${v.title}」（原本給${v.from}）${v.failed ? '連續失敗' : '逾期'}，營運長也排不出做法（${v.e}）。請老闆決定。`,
    en: (v: { title: S; from: S; failed: boolean; e: S }) => `Task "${v.title}" (originally ${v.from}'s) ${v.failed ? 'failed repeatedly' : 'is overdue'}, and the COO couldn't find a way either (${v.e}). Owner, please decide.`,
  },
  ciGreen: { 'zh-TW': (v: { b: S }) => `${v.b} 測試已經轉綠，結案`, en: (v: { b: S }) => `Tests on ${v.b} are green again; closing` },
  ciQueued: { 'zh-TW': (v: { tests: S }) => `排進技術長的本機開發修測試（${v.tests}）`, en: (v: { tests: S }) => `Queued for the CTO's local dev worker to fix the tests (${v.tests})` },
  ciSeeCi: { 'zh-TW': '看 CI', en: 'see CI' },
  ciPlanNote: {
    'zh-TW': '測試紅燈、本機開發不可用：照失敗的測試名稱找出要改的地方；做不到就 gap 請補工具，不要送老闆（不是五種之一）。',
    en: 'Tests are failing and the local dev worker is unavailable: use the failing test names to find what to change; if you cannot, use gap to ask for a tool. Do not send this to the owner (it is not one of the five kinds).',
  },
  dutyOk: { 'zh-TW': (v: { job: S }) => `排程「${v.job}」恢復正常，結案`, en: (v: { job: S }) => `Scheduled job "${v.job}" is back to normal; closing` },
  dutyFixTitle: { 'zh-TW': (v: { job: S }) => `修排程：${v.job}（兩天沒恢復）`, en: (v: { job: S }) => `Fix scheduled job: ${v.job} (not recovered for 2 days)` },
  dutyFixDetail: {
    'zh-TW': (v: { job: S; role: S }) => `排程「${v.job}」停了或失敗超過兩天，負責人 ${v.role} 處理不了，請技術長修。`,
    en: (v: { job: S; role: S }) => `Scheduled job "${v.job}" has been stopped or failing for over two days and ${v.role} (in charge) can't fix it. CTO, please fix it.`,
  },
  dutyRetry: { 'zh-TW': (v: { job: S; st: S }) => `排程「${v.job}」還沒恢復（${v.st}），下一場再看`, en: (v: { job: S; st: S }) => `Scheduled job "${v.job}" has not recovered yet (${v.st}); will check next round` },

  // ── 收件匣的動作（actions.ts） ──
  escApprovedNoFollowup: {
    'zh-TW': (v: { p: S }) => `決定人同意：${v.p}（沒有後續動作，老闆自己處理）`,
    en: (v: { p: S }) => `Decider approved: ${v.p} (no follow-up action; the owner handles it)`,
  },
  escOwnerDoesIt: { 'zh-TW': (v: { action: S }) => `決定人同意：${v.action} 由老闆自己做`, en: (v: { action: S }) => `Decider approved: the owner does ${v.action} personally` },
  escFollowupFailed: {
    'zh-TW': (v: { action: S; e: S }) => `決定人同意了，但「${v.action}」執行失敗：${v.e}`,
    en: (v: { action: S; e: S }) => `The decider approved, but "${v.action}" failed: ${v.e}`,
  },
  escDone: { 'zh-TW': (v: { action: S }) => `決定人同意後已做：${v.action}`, en: (v: { action: S }) => `Done after the decider approved: ${v.action}` },
  buildToolTitle: { 'zh-TW': (v: { tool: S; who: S }) => `補工具：${v.tool}（給${v.who}）`, en: (v: { tool: S; who: S }) => `Build tool: ${v.tool} (for ${v.who})` },
  requestToolSum: { 'zh-TW': (v: { tool: S }) => `缺工具「${v.tool}」，派技術長補`, en: (v: { tool: S }) => `Missing tool "${v.tool}"; asked the CTO to build it` },
  noReadView: { 'zh-TW': '這個專案還沒接唯讀 view 的讀取方法', en: 'This project has not set up a way to read read-only views' },
  badView: { 'zh-TW': (v: { view: S }) => `view 名稱不合法：${v.view}`, en: (v: { view: S }) => `Invalid view name: ${v.view}` },
  readView: { 'zh-TW': (v: { view: S }) => `讀 ${v.view}`, en: (v: { view: S }) => `Read ${v.view}` },
  reassignSum: {
    'zh-TW': (v: { to: S; note?: S | null }) => `改派給 ${v.to}${v.note ? `：${v.note}` : ''}`,
    en: (v: { to: S; note?: S | null }) => `Reassigned to ${v.to}${v.note ? `: ${v.note}` : ''}`,
  },

  // ── 工具說明（toolSpecs.ts） ──
  toolNameErr: { 'zh-TW': (v: { name: S }) => `工具名只能小寫英數底線：${v.name}`, en: (v: { name: S }) => `Tool names may only use lowercase letters, digits and underscores: ${v.name}` },
  toolSpecErr: { 'zh-TW': (v: { name: S }) => `工具 ${v.name} 要有 desc 與 input`, en: (v: { name: S }) => `Tool ${v.name} needs both desc and input` },

  // ── AI 額度（aiGuard.ts） ──
  aiFailed: { 'zh-TW': '失敗', en: 'failed' },
  raiseCap: {
    'zh-TW': (v: { spent: S; cap: number; step: number }) => `AI 呼叫本月已花 US$${v.spent}，到上限 US$${v.cap}。同意＝本月再加 US$${v.step}；不同意＝這個月只跑規則型的處理`,
    en: (v: { spent: S; cap: number; step: number }) => `AI calls have cost US$${v.spent} this month, reaching the US$${v.cap} limit. Approve = add US$${v.step} for this month; reject = only rule-based handling runs for the rest of the month`,
  },

  // ── 規劃器（planner.ts） ──
  pNotJson: { 'zh-TW': '不是 JSON', en: 'not JSON' },
  pBadAction: { 'zh-TW': (v: { a: S }) => `不能用的動作：${v.a}`, en: (v: { a: S }) => `action not allowed: ${v.a}` },
  pUsePlan: { 'zh-TW': (v: { a: S }) => `${v.a} 要用 plan owner／gap／delegate 表示`, en: (v: { a: S }) => `${v.a} must be expressed as plan owner / gap / delegate` },
  pBadTo: { 'zh-TW': (v: { to: S }) => `不能派給 ${v.to}`, en: (v: { to: S }) => `cannot assign to ${v.to}` },
  pNoTitle: { 'zh-TW': '派工沒有標題', en: 'delegate has no title' },
  pShortProposal: { 'zh-TW': '提案太短', en: 'proposal too short' },
  pFollowupNotInJob: { 'zh-TW': (v: { a: S }) => `followup 動作 ${v.a} 不在職位說明書`, en: (v: { a: S }) => `followup action ${v.a} is not in the job description` },
  pGapFields: { 'zh-TW': '缺工具要寫 tool 與 need', en: 'gap needs both tool and need' },
  pCloseSummary: { 'zh-TW': 'close 要寫做了什麼', en: 'close needs a summary of what was done' },
  pUnknownPlan: { 'zh-TW': (v: { k: S }) => `不認得的 plan：${v.k}`, en: (v: { k: S }) => `unknown plan: ${v.k}` },
  pNoRunner: { 'zh-TW': '這個專案沒有接 AI 規劃器（AiRunner）', en: 'This project has no AI planner (AiRunner) connected' },
  pParseFailed: { 'zh-TW': '解析失敗', en: 'parse failed' },
  pExtra: { 'zh-TW': (v: { x: S }) => `\n\n補充：${v.x}`, en: (v: { x: S }) => `\n\nExtra notes: ${v.x}` },
  pLastErr: { 'zh-TW': (v: { e: S }) => `\n\n上一次的回答不能用：${v.e}。請改。`, en: (v: { e: S }) => `\n\nYour last answer could not be used: ${v.e}. Please fix it.` },
  pNone: { 'zh-TW': '（沒有）', en: '(none)' },
  taskText: {
    'zh-TW': (v: { type: S; by: S; title: S; ref: S; payload: S }) => `任務類型：${v.type}\n派的人：${v.by}\n標題：${v.title}\n關聯：${v.ref}\n內容：${v.payload}`,
    en: (v: { type: S; by: S; title: S; ref: S; payload: S }) => `Task type: ${v.type}\nAssigned by: ${v.by}\nTitle: ${v.title}\nRelated to: ${v.ref}\nContent: ${v.payload}`,
  },
})

export type InboxMessages = typeof M
