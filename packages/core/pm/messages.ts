/** PM 給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type S = { s: string }
type N = { n: number }

export const M = defineMessages({
  // ── pending.ts（你還有 N 件沒回）──
  headline: {
    'zh-TW': (v: { n: number; dec: number }) => `你還有 ${v.n} 件沒回${v.dec ? `（其中待確認 ${v.dec} 件）` : ''}。回「第 N 件照做／不用／駁回」就好。`,
    en: (v: { n: number; dec: number }) => `You have ${v.n} item${v.n === 1 ? '' : 's'} waiting for your reply${v.dec ? ` (${v.dec} of them approval${v.dec === 1 ? '' : 's'})` : ''}. Just reply "item N approve / no / reject".`,
  },
  nothingLeft: { 'zh-TW': (v: S) => `${v.s}現在沒有要回的事了。`, en: (v: S) => `${v.s}${v.s ? ' ' : ''}There is nothing waiting for your reply now.` },
  reshow: {
    'zh-TW': (v: { why: string; list: string }) => `${v.why}重新列一次：\n${v.list}\n要處理哪一件請再說一次（例：「第 1 件照做」）。`,
    en: (v: { why: string; list: string }) => `${v.why}${v.why ? ' ' : ''}Here is the list again:\n${v.list}\nPlease say which one again (e.g. "item 1 approve").`,
  },
  listLine: { 'zh-TW': (v: { n: number; title: string }) => `第 ${v.n} 件：${v.title}`, en: (v: { n: number; title: string }) => `Item ${v.n}: ${v.title}` },
  draftTitle: { 'zh-TW': (v: S) => `討論會議「${v.s}」的結論草案還沒確認`, en: (v: S) => `Draft from discussion meeting "${v.s}" not confirmed yet` },
  askTitle: { 'zh-TW': (v: S) => `PM 問你：${v.s}`, en: (v: S) => `PM asked you: ${v.s}` },
  stale: { 'zh-TW': '清單是一陣子以前列的，可能變了，先不動手。', en: 'That list was shown a while ago and may have changed, so I did nothing.' },
  noSuchItem: {
    'zh-TW': (v: { n: number; len: number }) => `清單上沒有第 ${v.n} 件，上次列的是 ${v.len} 件。`,
    en: (v: { n: number; len: number }) => `There is no item ${v.n}; the last list had ${v.len} item${v.len === 1 ? '' : 's'}.`,
  },
  gone: {
    'zh-TW': (v: { n: number; title: string }) => `第 ${v.n} 件「${v.title}」已經處理過或不在了，先不動手。`,
    en: (v: { n: number; title: string }) => `Item ${v.n} ("${v.title}") was already handled or is gone, so I did nothing.`,
  },
  noRooms: { 'zh-TW': '這個專案沒有接會議室。', en: 'This project has no meeting rooms connected.' },
  draftSent: { 'zh-TW': (v: S) => `好，照草案派出去了：\n${v.s}`, en: (v: S) => `OK, assigned as drafted:\n${v.s}` },
  draftSentItem: { 'zh-TW': (v: { title: string; result: string }) => `・${v.title}（${v.result}）`, en: (v: { title: string; result: string }) => `- ${v.title} (${v.result})` },
  noItems: { 'zh-TW': '沒有待辦', en: 'No action items' },
  draftDropped: { 'zh-TW': (v: S) => `好，${v.s}的草案放棄，待辦不派。`, en: (v: S) => `OK, dropped the draft (${v.s}). No action items will be assigned.` },
  continueDraft: { 'zh-TW': (v: S) => `繼續討論剛剛那件（會議 ${v.s}）`, en: (v: S) => `Continue the last discussion (meeting ${v.s})` },
  reviseDraft: {
    'zh-TW': (v: { ref: string; rest: string; text: string }) => `對討論會議的結論草案（會議 ${v.ref}）的修改：${v.rest}\n改完帶改過的待辦確認派出去。\n草案：\n${v.text}`,
    en: (v: { ref: string; rest: string; text: string }) => `Changes to the draft conclusion of the discussion meeting (meeting ${v.ref}): ${v.rest}\nAfter revising, confirm and assign the revised action items.\nDraft:\n${v.text}`,
  },
  askAnswer: { 'zh-TW': (v: { q: string; rest: string }) => `（回覆你之前問的：${v.q}）${v.rest}`, en: (v: { q: string; rest: string }) => `(Answering your earlier question: ${v.q}) ${v.rest}` },
  onlyDecider: { 'zh-TW': '待確認只有決定人可以同意或駁回。', en: 'Only a decider can approve or reject approvals.' },
  askAction: { 'zh-TW': (v: S) => `「${v.s}」要同意、駁回，還是改完再議？`, en: (v: S) => `"${v.s}": approve, reject, or revise and resubmit?` },
  inMeeting: { 'zh-TW': '這件正在待確認會議裡討論，請到會議裡說。', en: 'This item is being discussed in the approvals meeting. Please decide it there.' },
  actApprove: { 'zh-TW': '同意', en: 'approved' },
  actReject: { 'zh-TW': '駁回', en: 'rejected' },
  actRevise: { 'zh-TW': '改完再議', en: 'sent back for revision' },
  decided: {
    'zh-TW': (v: { ok: boolean; title: string; act: string; msg: string }) => `${v.ok ? '好，' : '沒成功：'}「${v.title}」${v.act}${v.ok ? '了' : ''}。${v.msg}`,
    en: (v: { ok: boolean; title: string; act: string; msg: string }) => (v.ok ? `OK, "${v.title}" ${v.act}. ${v.msg}` : `Did not work: "${v.title}" not ${v.act}. ${v.msg}`),
  },

  // ── plans.ts（純函式）──
  badAnchor: { 'zh-TW': (v: S) => `版更錨點要是 YYYY-MM-DD：${v.s}`, en: (v: S) => `The release anchor must be YYYY-MM-DD: ${v.s}` },
  noNextRelease: { 'zh-TW': '算不出下一版', en: 'Could not work out the next release' },
  checkIdea: { 'zh-TW': '完整規劃至少要有 1 個原創點子', en: 'A full plan needs at least 1 original idea' },
  checkExpected: { 'zh-TW': (v: S) => `「${v.s}」沒寫預期效果`, en: (v: S) => `"${v.s}" has no expected result` },
  checkError: { 'zh-TW': (v: S) => `內容規則出錯：${v.s}`, en: (v: S) => `Content rule error: ${v.s}` },
  noData: { 'zh-TW': '沒有資料', en: 'No data' },
  reviewRule: {
    'zh-TW': '規則：沒效的不要換個說法再做一次，要換做法或放棄；有效的加碼或延伸；看不出來的先補量得到的方法；「下一期要調整」照做。',
    en: 'Rules: do not repeat what did not work under a new name; change the approach or drop it. Double down on or extend what worked. For anything unclear, first add a way to measure it. Follow "adjust next period".',
  },
  rvPeriod: { 'zh-TW': (v: { p: string; s: string }) => `${v.p}：${v.s}`, en: (v: { p: string; s: string }) => `${v.p}: ${v.s}` },
  rvHits: {
    'zh-TW': (v: { hit: number; partial: number; miss: number; unknown: number }) => `命中 ${v.hit} 件、部分 ${v.partial} 件、沒效 ${v.miss} 件、看不出來 ${v.unknown} 件`,
    en: (v: { hit: number; partial: number; miss: number; unknown: number }) => `Hit ${v.hit}, partial ${v.partial}, missed ${v.miss}, unclear ${v.unknown}`,
  },
  rvGood: { 'zh-TW': (v: S) => `有效：${v.s}`, en: (v: S) => `Worked: ${v.s}` },
  rvBad: { 'zh-TW': (v: S) => `沒效：${v.s}`, en: (v: S) => `Did not work: ${v.s}` },
  rvNext: { 'zh-TW': (v: S) => `下一期要調整：${v.s}`, en: (v: S) => `Adjust next period: ${v.s}` },
  rvHead: { 'zh-TW': (v: { s: string; rule: string }) => `上一期的追蹤回顧：\n${v.s}\n${v.rule}`, en: (v: { s: string; rule: string }) => `Review of the previous period:\n${v.s}\n${v.rule}` },
  listSep: { 'zh-TW': '、', en: ', ' },
  semiSep: { 'zh-TW': '；', en: '; ' },
  needFull: { 'zh-TW': '要完整', en: 'needs full plan' },
  needRough: { 'zh-TW': '至少粗規劃', en: 'at least a rough plan' },
  issueMissing: {
    'zh-TW': (v: { label: string; n: number; missing: number; list: string }) => `${v.label}未來 ${v.n} 期還有 ${v.missing} 期沒排滿：${v.list}，請補上`,
    en: (v: { label: string; n: number; missing: number; list: string }) => `${v.label}: ${v.missing} of the next ${v.n} periods are not fully planned: ${v.list}. Please fill them in`,
  },
  issueMissingItem: { 'zh-TW': (v: { p: string; need: string }) => `${v.p}（${v.need}）`, en: (v: { p: string; need: string }) => `${v.p} (${v.need})` },
  issueReview: {
    'zh-TW': (v: { label: string; s: string }) => `${v.label}已到期還沒期末回顧：${v.s}，請跑回顧並把結論用在下一期`,
    en: (v: { label: string; s: string }) => `${v.label}: end-of-period review overdue for ${v.s}. Please run the review and use the result in the next period`,
  },
  issueContent: {
    'zh-TW': (v: { label: string; s: string }) => `${v.label}的規劃內容不對：${v.s}，請重寫`,
    en: (v: { label: string; s: string }) => `${v.label}: the plan content is wrong: ${v.s}. Please rewrite it`,
  },
  issueClash: {
    'zh-TW': (v: { label: string; p: string; big: string; dates: string }) => `${v.label} ${v.p} 這週的大活動（${v.big}）跟版更日 ${v.dates} 同一週，請確認不撞同一天`,
    en: (v: { label: string; p: string; big: string; dates: string }) => `${v.label} ${v.p}: this week's big campaigns (${v.big}) fall in the same week as release ${v.dates}. Make sure they are not on the same day`,
  },

  // ── team.ts（PM 團隊）──
  lineDev: { 'zh-TW': '開發', en: 'Dev' },
  lineOps: { 'zh-TW': '營運', en: 'Ops' },
  roleDevPm: { 'zh-TW': '開發 PM', en: 'dev PM' },
  roleOpsPm: { 'zh-TW': '運營 PM', en: 'ops PM' },
  planSystem: {
    'zh-TW': (v: { project: string; role: string; period: string; date: string; full: boolean; rules: string; owners: string }) => `你是「${v.project}」的${v.role}，要寫 ${v.period}（${v.date}）這一期的${v.full ? '完整需求' : '粗規劃（主題、目標、預計工作）'}。
共同規矩：
${v.rules}
規矩：先讀 PRD 與「已經有的」清單，已經有的不要再當新功能；每期至少 1 個原創點子；每件寫預期效果（盡量有數字）；花錢的寫 spend（金額），動到客人的錢或權益的 touches_customers=true（這兩種會先送老闆）。
${v.owners}
只回 JSON：{"theme":"主題（30 字內）","goals":["目標"],"items":[{"title":"一件事","why":"為什麼","owner":"…","size":"S|M|L","detail":"要做什麼${v.full ? '（具體）' : ''}","expected":"預期效果","spend":0,"touches_customers":false}],"ideas":[{"title":"原創點子","why":"為什麼","expected":"預期"}],"prd_updates":["PRD 要改哪一節"]}
繁體中文、台灣用語、不用 emoji、精簡。`,
    en: (v: { project: string; role: string; period: string; date: string; full: boolean; rules: string; owners: string }) => `You are the ${v.role} for "${v.project}". Write the ${v.full ? 'full requirements' : 'rough plan (theme, goals, planned work)'} for period ${v.period} (${v.date}).
Shared rules:
${v.rules}
Rules: read the PRD and the "already exists" list first, and do not plan existing things as new features; at least 1 original idea per period; give every item an expected result (with numbers where possible); put the amount in spend for anything that costs money, and set touches_customers=true for anything touching customers' money or rights (both go to the owner first).
${v.owners}
Reply with JSON only: {"theme":"theme (under 30 characters)","goals":["goal"],"items":[{"title":"one item","why":"why","owner":"…","size":"S|M|L","detail":"what to do${v.full ? ' (specific)' : ''}","expected":"expected result","spend":0,"touches_customers":false}],"ideas":[{"title":"original idea","why":"why","expected":"expected"}],"prd_updates":["which PRD section to change"]}
Write in English, no emoji, keep it short.`,
  },
  ownersDev: { 'zh-TW': (v: S) => `owner 填範圍：${v.s}`, en: (v: S) => `owner is the area: ${v.s}` },
  ownersOps: { 'zh-TW': (v: S) => `owner 填員工 id：${v.s}`, en: (v: S) => `owner is the agent id: ${v.s}` },
  ownersNone: { 'zh-TW': '（沒有可派的人就留空）', en: '(leave empty if there is nobody to assign)' },
  ctxPrd: { 'zh-TW': (v: S) => `PRD（節錄）：\n${v.s}`, en: (v: S) => `PRD (excerpt):\n${v.s}` },
  ctxNoPrd: {
    'zh-TW': 'PRD：（還沒有，照專案名稱與已經有的清單規劃，並在 prd_updates 寫要補哪幾節）',
    en: 'PRD: (none yet; plan from the project name and the "already exists" list, and list the sections to add in prd_updates)',
  },
  ctxExisting: { 'zh-TW': (v: S) => `已經有、不要再當新功能做：\n${v.s}`, en: (v: S) => `Already exists, do not build as new features:\n${v.s}` },
  ctxOthers: { 'zh-TW': (v: S) => `其他幾期已經排的：\n${v.s}`, en: (v: S) => `Already planned in other periods:\n${v.s}` },
  ctxData: { 'zh-TW': (v: S) => `數據：\n${v.s}`, en: (v: S) => `Data:\n${v.s}` },
  otherPlan: { 'zh-TW': (v: { p: string; theme: string; items: string }) => `${v.p}「${v.theme}」：${v.items}`, en: (v: { p: string; theme: string; items: string }) => `${v.p} "${v.theme}": ${v.items}` },
  noRunner: { 'zh-TW': '這個專案沒有接 AI（AiRunner），PM 規劃先停', en: 'This project has no AI connected (AiRunner), so PM planning is paused' },
  quota: { 'zh-TW': (v: S) => `AI 額度：${v.s}，等額度恢復再規劃`, en: (v: S) => `AI quota: ${v.s}. Planning will resume when quota is back` },
  fixNote: { 'zh-TW': (v: S) => `\n\n這一期之前的版本被退回，要改：${v.s}`, en: (v: S) => `\n\nThe previous version of this period was sent back. Fix: ${v.s}` },
  feedback: { 'zh-TW': (v: S) => `\n\n上一版沒過內容規則：${v.s}。照這些改寫。`, en: (v: S) => `\n\nThe last version failed the content rules: ${v.s}. Rewrite to fix these.` },
  badFormat: { 'zh-TW': '格式不對（要有 theme 與 items）', en: 'Wrong format (needs theme and items)' },
  planFailed: { 'zh-TW': (v: { p: string; s: string }) => `規劃 ${v.p} 兩次都沒過：${v.s}`, en: (v: { p: string; s: string }) => `Planning ${v.p} failed twice: ${v.s}` },
  sumPlanDev: { 'zh-TW': (v: { p: string; full: boolean }) => `規劃開發 ${v.p}（${v.full ? '完整需求' : '粗規劃'}）`, en: (v: { p: string; full: boolean }) => `Plan dev ${v.p} (${v.full ? 'full requirements' : 'rough plan'})` },
  sumPlanOps: { 'zh-TW': (v: { p: string; full: boolean }) => `規劃營運 ${v.p} 這週（${v.full ? '完整方案' : '粗規劃'}）`, en: (v: { p: string; full: boolean }) => `Plan ops for the week of ${v.p} (${v.full ? 'full plan' : 'rough plan'})` },
  devTaskTitle: { 'zh-TW': (v: { p: string; s: string }) => `【${v.p}】${v.s}`, en: (v: { p: string; s: string }) => `[${v.p}] ${v.s}` },
  devFlow: { 'zh-TW': '開發 PM 派的需求：照 PRD 做、寫測試、CI 綠才算完成', en: 'Requirement from the dev PM: build to the PRD, write tests, done only when CI is green' },
  sumAssignDev: { 'zh-TW': (v: S) => `派開發需求：${v.s}`, en: (v: S) => `Assign dev request: ${v.s}` },
  noOpsAssignee: { 'zh-TW': (v: { title: string; owner: string }) => `營運方案「${v.title}」沒有可派的員工（${v.owner || '空'}）`, en: (v: { title: string; owner: string }) => `Ops plan "${v.title}" has no agent to assign (${v.owner || 'empty'})` },
  opsTaskTitle: { 'zh-TW': (v: { p: string; s: string }) => `【營運 ${v.p}】${v.s}`, en: (v: { p: string; s: string }) => `[Ops ${v.p}] ${v.s}` },
  sumAssignOps: { 'zh-TW': (v: S) => `派營運方案：${v.s}`, en: (v: S) => `Assign ops plan: ${v.s}` },
  noPlan: { 'zh-TW': (v: S) => `沒有 ${v.s} 的規劃`, en: (v: S) => `No plan for ${v.s}` },
  reviewSystem: {
    'zh-TW': (v: { project: string; p: string }) => `你是「${v.project}」的 PM，寫 ${v.p} 這一期的期末回顧：逐件對照預期與實際。只用給你的數據下判斷，沒有數據就 verdict=unknown 並寫缺什麼，不要編數字。只回 JSON：{"summary":"整期結論","items":[{"title":"規劃書裡的標題（原字不改）","expected":"","actual":"","verdict":"hit|partial|miss|unknown","note":""}],"next_actions":["下一期要調整什麼"]}`,
    en: (v: { project: string; p: string }) => `You are the PM for "${v.project}". Write the end-of-period review for ${v.p}: compare expected and actual item by item. Judge only from the data given; with no data use verdict=unknown and say what is missing; never make up numbers. Write the text in English. Reply with JSON only: {"summary":"overall conclusion","items":[{"title":"title from the plan (exactly as written)","expected":"","actual":"","verdict":"hit|partial|miss|unknown","note":""}],"next_actions":["what to adjust next period"]}`,
  },
  reviewUser: { 'zh-TW': (v: { plan: string; data: string }) => `規劃：${v.plan}\n數據：${v.data}`, en: (v: { plan: string; data: string }) => `Plan: ${v.plan}\nData: ${v.data}` },
  none: { 'zh-TW': '（沒有）', en: '(none)' },
  badReview: { 'zh-TW': '回顧格式不對', en: 'Wrong review format' },
  sumReview: { 'zh-TW': (v: S) => `期末回顧 ${v.s}`, en: (v: S) => `End-of-period review ${v.s}` },
  followSummary: {
    'zh-TW': (v: { open: number; late: number; top: string }) => `進行中 ${v.open} 件、逾期 ${v.late} 件${v.top ? `（最多：${v.top}）` : ''}`,
    en: (v: { open: number; late: number; top: string }) => `${v.open} open, ${v.late} overdue${v.top ? ` (most: ${v.top})` : ''}`,
  },
  overdueWarn: { 'zh-TW': (v: N) => `逾期的任務有 ${v.n} 件，營運長會接手，資深產品經理在追。`, en: (v: N) => `${v.n} tasks are overdue. The COO will take over and the senior PM is following up.` },
  sumFollow: { 'zh-TW': '追各員工逾期的任務', en: 'Follow up on overdue tasks' },
  adjustTitle: { 'zh-TW': (v: S) => `【資深產品經理】${v.s}`, en: (v: S) => `[Senior PM] ${v.s}` },
  teamIssues: { 'zh-TW': (v: { n: number; d: number }) => `PM 追蹤：${v.n} 項要調整（派 ${v.d} 張）`, en: (v: { n: number; d: number }) => `PM follow-up: ${v.n} thing${v.n === 1 ? '' : 's'} to adjust (${v.d} task${v.d === 1 ? '' : 's'} sent)` },
  teamOk: { 'zh-TW': 'PM 的 4 期規劃、回顧、內容、時程都正常', en: 'PM plans for the next 4 periods, reviews, content and timing all look fine' },
  sumTeam: { 'zh-TW': '追蹤 PM 的規劃、回顧、內容與撞期', en: 'Check PM plans, reviews, content and schedule clashes' },
  mergeSummary: {
    'zh-TW': (v: { label: string; s: string; bad: number }) => `${v.label}：${v.s || '都已就緒'}${v.bad ? `（${v.bad} 件下次再試）` : ''}`,
    en: (v: { label: string; s: string; bad: number }) => `${v.label}: ${v.s || 'all set'}${v.bad ? ` (${v.bad} to retry next time)` : ''}`,
  },
  needMissing: { 'zh-TW': '規劃', en: 'Plan' },
  needStale: { 'zh-TW': '照新規則重寫', en: 'Rewrite under new rules' },
  needRefine: { 'zh-TW': '細化', en: 'Refine' },
  planDone: {
    'zh-TW': (v: { p: string; theme: string; full: boolean; n: number }) => `${v.p}「${v.theme}」${v.full ? '完整' : '粗'} ${v.n} 件`,
    en: (v: { p: string; theme: string; full: boolean; n: number }) => `${v.p} "${v.theme}" ${v.full ? 'full' : 'rough'}, ${v.n} item${v.n === 1 ? '' : 's'}`,
  },
  escSpend: { 'zh-TW': (v: { n: number; cur: string }) => `要花約 ${v.n}（${v.cur}）`, en: (v: { n: number; cur: string }) => `will cost about ${v.n} (${v.cur})` },
  escCustomers: { 'zh-TW': '會動到客人的錢或權益', en: 'touches customers\' money or rights' },
  escProposal: { 'zh-TW': (v: { p: string; title: string; s: string }) => `${v.p}「${v.title}」${v.s}`, en: (v: { p: string; title: string; s: string }) => `${v.p} "${v.title}" ${v.s}` },
  escTitleSpend: { 'zh-TW': (v: { n: number; cur: string }) => `要花約 ${v.n} ${v.cur}`, en: (v: { n: number; cur: string }) => `will cost about ${v.n} ${v.cur}` },
  escTitleCustomers: { 'zh-TW': '會動到客人權益', en: 'touches customer rights' },
  escWhy: { 'zh-TW': (v: { why: string; exp: string }) => `${v.why || '照規劃'}。預期：${v.exp || '（沒寫）'}`, en: (v: { why: string; exp: string }) => `${v.why || 'Per the plan'}. Expected: ${v.exp || '(not given)'}` },
  escEffect: { 'zh-TW': (v: S) => `同意後照規劃派工做「${v.s}」；不同意這件就不做，這期其他工作照常。`, en: (v: S) => `If approved, "${v.s}" is assigned as planned; if not, only this item is dropped and the rest of the period goes ahead.` },
  escScope: { 'zh-TW': (v: { p: string; s: string }) => `只有 ${v.p} 的「${v.s}」這一件`, en: (v: { p: string; s: string }) => `Only "${v.s}" in ${v.p}` },
  assignNote: { 'zh-TW': (v: S) => `派工：${v.s}`, en: (v: S) => `Assign: ${v.s}` },
  devDaily: { 'zh-TW': '開發 PM 每日', en: 'Dev PM daily' },
  opsDaily: { 'zh-TW': '運營 PM 每日', en: 'Ops PM daily' },
  pmDaily: { 'zh-TW': '資深產品經理每日', en: 'Senior PM daily' },
  reviewOutput: { 'zh-TW': '審 PM 的計畫內容', en: 'Review the PM plan content' },
  tool_plan_dev_roadmap: { 'zh-TW': '規劃開發的一期', en: 'Plan one dev period' },
  tool_plan_ops_week: { 'zh-TW': '規劃營運的一週', en: 'Plan one ops week' },
  tool_assign_dev_request: { 'zh-TW': '派開發需求給技術長', en: 'Assign a dev request to the CTO' },
  tool_assign_ops_task: { 'zh-TW': '派營運方案給員工', en: 'Assign an ops plan to an agent' },
  tool_review_period: { 'zh-TW': '寫一期的期末回顧', en: 'Write an end-of-period review' },
  tool_follow_up_tasks: { 'zh-TW': '追逾期任務', en: 'Follow up on overdue tasks' },
  tool_review_pm_team: { 'zh-TW': '追蹤 PM 的規劃', en: 'Check PM plans' },
  dailyPm: { 'zh-TW': '每日：追逾期任務、看 PM 的 4 期規劃', en: 'Daily: follow up overdue tasks, check PM plans for the next 4 periods' },
  dailyDev: { 'zh-TW': '每日：補滿未來 4 期開發規劃、派工、回顧', en: 'Daily: fill the next 4 dev periods, assign work, run reviews' },
  dailyOps: { 'zh-TW': '每日：補滿未來 4 週營運方案、派工、回顧', en: 'Daily: fill the next 4 ops weeks, assign work, run reviews' },
  weeklyDev: { 'zh-TW': '每週一：細化開發路線', en: 'Mondays: refine the dev roadmap' },
  weeklyOps: { 'zh-TW': '每週一：細化營運方案', en: 'Mondays: refine the ops plan' },
})
