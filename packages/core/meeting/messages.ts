/** 會議給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type S = { s: string }
type N = { n: number }

export const M = defineMessages({
  // ── agenda（純函式）──
  outsideResult: { 'zh-TW': '已在會外處理或過期', en: 'Handled outside the meeting or expired' },
  askDecision: { 'zh-TW': '要同意、駁回，還是再討論？', en: 'Approve, reject, or discuss more?' },
  noAdvice: { 'zh-TW': '主持人沒能給建議，請直接決定。', en: 'The host could not give a recommendation. Please decide directly.' },
  recApprove: { 'zh-TW': '建議同意', en: 'Recommend: approve' },
  recReject: { 'zh-TW': '建議不同意', en: 'Recommend: reject' },
  recNone: { 'zh-TW': '請你直接決定', en: 'Please decide directly' },
  colon: { 'zh-TW': '：', en: ': ' },
  riskLine: { 'zh-TW': (v: S) => `同意前注意：${v.s}`, en: (v: S) => `Before approving, note: ${v.s}` },
  intro: {
    'zh-TW': (v: { i: number; n: number; title: string; why: string; effect: string; scope: string }) => `第 ${v.i}／${v.n} 件：${v.title}\n為什麼：${v.why}\n同意後：${v.effect}\n範圍：${v.scope}`,
    en: (v: { i: number; n: number; title: string; why: string; effect: string; scope: string }) => `Item ${v.i}/${v.n}: ${v.title}\nWhy: ${v.why}\nIf approved: ${v.effect}\nScope: ${v.scope}`,
  },
  sumApproved: { 'zh-TW': '同意並已執行', en: 'Approved and done' },
  sumRejected: { 'zh-TW': '駁回', en: 'Rejected' },
  sumRevise: { 'zh-TW': '改完再議', en: 'Revise and resubmit' },
  sumSkipped: { 'zh-TW': '跳過（留在待確認）', en: 'Skipped (still in approvals)' },
  sumOutside: { 'zh-TW': '已在會外處理', en: 'Handled outside the meeting' },
  sumLine: {
    'zh-TW': (v: { label: string; n: number; list: string }) => `${v.label}（${v.n}）：${v.list}`,
    en: (v: { label: string; n: number; list: string }) => `${v.label} (${v.n}): ${v.list}`,
  },
  sumResult: { 'zh-TW': (v: S) => `（${v.s}）`, en: (v: S) => ` (${v.s})` },
  sumSep: { 'zh-TW': '；', en: '; ' },
  sumHead: { 'zh-TW': '會議結束。', en: 'Meeting ended.' },
  sumNone: { 'zh-TW': '沒有討論任何一件。', en: 'No items were discussed.' },

  // ── kinds（純函式）──
  roomsBusy: {
    'zh-TW': '兩間會議室都在用。要排隊等其中一場結束，還是先暫停（散會）其中一場？',
    en: 'Both meeting rooms are in use. Do you want to wait in line for one to finish, or pause (end) one of them?',
  },
  wrapIdle: { 'zh-TW': '無人在場自動散會。', en: 'Nobody was in the room, so the meeting ended automatically.' },
  wrapDecision: { 'zh-TW': (v: S) => `結論：${v.s}`, en: (v: S) => `Conclusion: ${v.s}` },
  wrapBlocked: { 'zh-TW': (v: S) => `待辦沒派：${v.s}`, en: (v: S) => `Action items not assigned: ${v.s}` },
  wrapItem: {
    'zh-TW': (v: { who: string; title: string; result: string }) => `・${v.who}：${v.title}（${v.result}）`,
    en: (v: { who: string; title: string; result: string }) => `- ${v.who}: ${v.title} (${v.result})`,
  },
  wrapPending: { 'zh-TW': (v: S) => `待繼續：${v.s}`, en: (v: S) => `To continue: ${v.s}` },
  draftHead: { 'zh-TW': '老闆離席，以下尚未確認（待辦都還沒派）：', en: 'The owner left, so this is not confirmed yet (no action items assigned):' },
  draftDecision: { 'zh-TW': (v: S) => `結論草案：${v.s}`, en: (v: S) => `Draft conclusion: ${v.s}` },
  draftItem: {
    'zh-TW': (v: { i: number; who: string; title: string; days: number; owner: boolean }) => `${v.i}. ${v.who}：${v.title}（建議 ${v.days} 天內${v.owner ? '，要老闆確認' : ''}）`,
    en: (v: { i: number; who: string; title: string; days: number; owner: boolean }) => `${v.i}. ${v.who}: ${v.title} (suggested within ${v.days} day${v.days === 1 ? '' : 's'}${v.owner ? ', needs owner approval' : ''})`,
  },
  draftNoItems: { 'zh-TW': '沒有建議的待辦。', en: 'No suggested action items.' },
  draftTail: {
    'zh-TW': '說「照這個做」就派出去；要改哪一件直接說；說「繼續討論剛剛那件」就再開一場。',
    en: 'Say "do it" to assign these; say what to change if needed; say "continue the last discussion" to open another meeting.',
  },
  wrapPrompt: {
    'zh-TW': (v: { project: string; host: string; label: string; topic: string; ids: string; ideas: boolean; ownerTypes: string; context: string }) => `你是「${v.project}」AI 團隊的「${v.host}」，這場「${v.label}」（${v.topic}）要散會了，請整理結論與待辦。只回一個 JSON，不要其他字：
{"decision":"結論（150 字內，講共識、決定與理由，有數字要附出處）","action_items":[{"to":"員工代號","title":"一句話要做什麼","detail":"怎麼做、怎麼量成效","due_days":3,"needs_owner":null}],"pending":"還沒講完、下次要接著討論的（沒有就空字串）"${v.ideas ? ',"ideas":[{"title":"點子標題","why":"為什麼（帶數據）","proposed_by":"員工代號"}]' : ''}}
- action_items 最多 5 件，to 只能是：${v.ids}；due_days 1～14（幾天內做完）。真人說要做、同意要做的才列，討論過被否決的不列；沒有待辦就空陣列。
- 屬於要老闆授權的（${v.ownerTypes}），needs_owner 填那一種（會送老闆待確認），其餘 null。
- 繁體中文、純文字、不用 emoji、不客套；只根據會議裡真的講過的內容，不准編。
${v.context ? `開會前的 PM 對話：\n${v.context}` : ''}`,
    en: (v: { project: string; host: string; label: string; topic: string; ids: string; ideas: boolean; ownerTypes: string; context: string }) => `You are the "${v.host}" on the "${v.project}" AI team. This "${v.label}" (${v.topic}) is ending; summarize the conclusion and action items. Reply with a single JSON object and nothing else:
{"decision":"conclusion (under 100 words: the consensus, the decision and why; cite sources for any numbers)","action_items":[{"to":"agent id","title":"one line: what to do","detail":"how to do it and how to measure it","due_days":3,"needs_owner":null}],"pending":"what is unfinished and should continue next time (empty string if none)"${v.ideas ? ',"ideas":[{"title":"idea title","why":"why (with data)","proposed_by":"agent id"}]' : ''}}
- At most 5 action_items; "to" must be one of: ${v.ids}; due_days 1-14 (days to finish). Only list what people said or agreed to do; leave out anything that was rejected; use an empty array if there are none.
- If an item needs the owner's authority (${v.ownerTypes}), set needs_owner to that kind (it goes to the owner for approval); otherwise null.
- Answer in English, plain text, no emoji, no pleasantries; use only what was actually said in the meeting, never make things up.
${v.context ? `PM conversation before the meeting:\n${v.context}` : ''}`,
  },
  idsSep: { 'zh-TW': '、', en: ', ' },

  // ── meeting.ts（待確認會議）──
  notFound: { 'zh-TW': '找不到這場會議', en: 'Meeting not found' },
  casFail: { 'zh-TW': '議程同時被改太多次，請再說一次', en: 'The agenda was changed by others too many times at once. Please say it again.' },
  closeIdle: {
    'zh-TW': (v: N) => `會議室超過 30 分鐘沒有人在，自動散會。${v.n ? `還沒決定的 ${v.n} 件留在待確認。` : ''}`,
    en: (v: N) => `Nobody has been in the room for over 30 minutes, so the meeting ended automatically.${v.n ? ` The ${v.n} undecided item${v.n === 1 ? '' : 's'} stay${v.n === 1 ? 's' : ''} in approvals.` : ''}`,
  },
  closeEnd: {
    'zh-TW': (v: N) => `散會。${v.n ? `還沒決定的 ${v.n} 件留在待確認。` : ''}`,
    en: (v: N) => `Meeting ended.${v.n ? ` The ${v.n} undecided item${v.n === 1 ? '' : 's'} stay${v.n === 1 ? 's' : ''} in approvals.` : ''}`,
  },
  decisionsTopic: { 'zh-TW': '待確認', en: 'Approvals' },
  nothingPending: { 'zh-TW': '現在沒有待確認的事。', en: 'There is nothing waiting for approval right now.' },
  openDecisions: {
    'zh-TW': (v: N) => `開會：這場要討論 ${v.n} 件待確認，一件一件來。決定用講的就好（例：「這件同意」「駁回」「再討論」「跳過」「散會」）。`,
    en: (v: N) => `Meeting started: ${v.n} approval${v.n === 1 ? '' : 's'} to discuss, one at a time. Just say your decision (e.g. "approve", "reject", "discuss more", "skip", "end meeting").`,
  },
  concludeSystem: {
    'zh-TW': '你是會議主持人。照這件待確認與大家的討論，給一個結論：建議同意或不同意、一句理由、同意前要注意的風險。真人之間有討論就先一句總結。只回 JSON：{"recommend":"approve|reject|null","reason":"","risk":""}',
    en: 'You are the meeting host. Based on this approval item and the discussion, give a conclusion: recommend approve or reject, one-sentence reason, and the risk to note before approving. If the people discussed it, start the reason with a one-line summary. Write reason and risk in English. Reply with JSON only: {"recommend":"approve|reject|null","reason":"","risk":""}',
  },
  talkHead: { 'zh-TW': (v: S) => `討論：\n${v.s}`, en: (v: S) => `Discussion:\n${v.s}` },
  noTalk: { 'zh-TW': '（還沒有人說話）', en: '(nobody has spoken yet)' },
  decideDirect: { 'zh-TW': '請你直接決定。', en: 'Please decide directly.' },
  repeatConclusion: {
    'zh-TW': (v: S) => `我的看法跟剛才一樣。還有要補充的嗎？有新的考量我再重新整理；${v.s}`,
    en: (v: S) => `My view is the same as before. Anything to add? If there is something new I will rethink it. ${v.s}`,
  },
  intentSystem: {
    'zh-TW': '判斷決定人這句話是不是在對目前這件待確認做決定。只回 JSON：{"decide":"approve|reject|revise|skip|end|continue|conclude|none","reason":"一句理由"}。「不要駁回」＝同意、「別同意」＝駁回；只是在討論就回 none。',
    en: 'Decide whether the decider\'s message is a decision on the current approval item. Reply with JSON only: {"decide":"approve|reject|revise|skip|end|continue|conclude|none","reason":"one-sentence reason in English"}. "don\'t reject" = approve, "don\'t approve" = reject; if they are only discussing, reply none.',
  },
  waitOther: {
    'zh-TW': (v: S) => `收到。${v.s} 也在會議室，等他也說一聲才執行（他離開了就照你的決定）。`,
    en: (v: S) => `Got it. ${v.s} is also in the room, so I will wait for them before acting (if they leave, your decision stands).`,
  },
  split: {
    'zh-TW': (v: S) => `兩位的決定不一樣，回到討論。哪裡還有疑慮可以直接說。${v.s}`,
    en: (v: S) => `You two decided differently, so we are back to discussion. Say what still worries you. ${v.s}`,
  },
  reviseDefault: { 'zh-TW': '照會議討論修改', en: 'Revise as discussed in the meeting' },
  execError: { 'zh-TW': (v: S) => `執行時出錯：${v.s}`, en: (v: S) => `Error while running it: ${v.s}` },
  actApprove: { 'zh-TW': '同意', en: 'Approved' },
  actReject: { 'zh-TW': '駁回', en: 'Rejected' },
  actRevise: { 'zh-TW': '改完再議', en: 'Revise and resubmit' },
  decisionPost: { 'zh-TW': (v: { act: string; title: string; msg: string }) => `${v.act}：${v.title}。${v.msg}`, en: (v: { act: string; title: string; msg: string }) => `${v.act}: ${v.title}. ${v.msg}` },
  ended: { 'zh-TW': '會議已經結束', en: 'The meeting has already ended' },
  empty: { 'zh-TW': '沒有內容', en: 'Nothing was said' },
  unsure: { 'zh-TW': (v: S) => `我不太確定你的意思。${v.s}`, en: (v: S) => `I am not sure what you mean. ${v.s}` },
  confirmAsk: {
    'zh-TW': (v: S) => `我理解你的意思是「同意」這件（${v.s}）。確定的話請回「確定」，或直接說「這件同意」；不是的話請講清楚。`,
    en: (v: S) => `I understand you want to approve this item (${v.s}). If so, reply "yes" or just say "approve"; if not, please say what you mean.`,
  },
  continueOk: { 'zh-TW': '好，繼續討論。還有什麼要補充或想問的？', en: 'OK, let\'s keep discussing. Anything to add or ask?' },
  skippedResult: { 'zh-TW': '跳過，留在待確認', en: 'Skipped, still in approvals' },
  skippedPost: { 'zh-TW': (v: S) => `跳過：${v.s}（留在待確認）。`, en: (v: S) => `Skipped: ${v.s} (still in approvals).` },
  replySystem: {
    'zh-TW': '你是會議主持人。回答真人剛剛的問題或回應他的意見（120 字內、不客套、講數字要有出處、查不到說查不到）。不要替決定人做決定。',
    en: 'You are the meeting host. Answer the person\'s question or respond to their point (under 80 words, no pleasantries, cite sources for numbers, say so if you cannot find out). Do not make the decision for the decider. Answer in English.',
  },
  recentTalk: { 'zh-TW': (v: S) => `最近的對話：\n${v.s}`, en: (v: S) => `Recent conversation:\n${v.s}` },
  replyFallback: { 'zh-TW': (v: S) => `收到，記下來了。關於「${v.s}」還有其他問題嗎？`, en: (v: S) => `Got it, noted. Any other questions about "${v.s}"?` },
  replyFallbackIdeas: { 'zh-TW': (v: S) => `收到，記下來了。關於「${v.s}」還有其他想法嗎？`, en: (v: S) => `Got it, noted. Any other thoughts on "${v.s}"?` },
  inMeeting: { 'zh-TW': '這件在會議中，請在會議裡用講的決定', en: 'This item is in a meeting. Please decide it by talking in the meeting.' },

  // ── rooms.ts（其他會議）──
  stage_standup: { 'zh-TW': '報告昨天做了什麼、今天要做什麼、卡在哪（三句內，有數字附出處）', en: 'Report what you did yesterday, what you will do today and what is blocking you (three sentences max, cite sources for numbers)' },
  stage_ideation1: { 'zh-TW': '帶數據提一個點子', en: 'Pitch one idea backed by data' },
  stage_ideation2: { 'zh-TW': '挑戰別人的點子、投票選出最值得做的', en: 'Challenge the other ideas and vote for the one most worth doing' },
  stage_emergency1: { 'zh-TW': '你查到的原因與影響範圍', en: 'The cause you found and how far the impact goes' },
  stage_emergency2: { 'zh-TW': '建議怎麼處理、誰負責', en: 'How you suggest handling it and who owns it' },
  speaker: {
    'zh-TW': (v: { project: string; title: string; dept: string; label: string; topic: string; extra: string }) => `你是「${v.project}」AI 團隊的「${v.title}」（${v.dept}），在「${v.label}」（${v.topic}）發言。` +
      `120 字內、繁體中文、不客套、不用 emoji；講數字要附出處，查不到說查不到；不要替決定人做決定。${v.extra ? `\n${v.extra}` : ''}`,
    en: (v: { project: string; title: string; dept: string; label: string; topic: string; extra: string }) => `You are the "${v.title}" (${v.dept}) on the "${v.project}" AI team, speaking in the "${v.label}" (${v.topic}). ` +
      `Under 80 words, in English, no pleasantries, no emoji; cite sources for numbers, say so if you cannot find out; do not make the decision for the decider.${v.extra ? `\n${v.extra}` : ''}`,
  },
  meetingWord: { 'zh-TW': '會議', en: 'Meeting' },
  noSuchAgent: { 'zh-TW': (v: S) => `沒派成：沒有 ${v.s} 這位員工`, en: (v: S) => `Not assigned: there is no agent ${v.s}` },
  actionTitle: { 'zh-TW': (v: { label: string; title: string }) => `${v.label}決議：${v.title}`, en: (v: { label: string; title: string }) => `${v.label} action: ${v.title}` },
  escProposal: {
    'zh-TW': (v: { label: string; topic: string; who: string; title: string; detail: string }) => `${v.label}「${v.topic}」的決議：請${v.who}「${v.title}」。${v.detail}`,
    en: (v: { label: string; topic: string; who: string; title: string; detail: string }) => `${v.label} "${v.topic}" decided: ${v.who} to "${v.title}". ${v.detail}`,
  },
  escTitle: { 'zh-TW': (v: { who: string; title: string }) => `${v.who}要做：${v.title}`, en: (v: { who: string; title: string }) => `${v.who} to do: ${v.title}` },
  escWhy: { 'zh-TW': (v: { label: string; s: string }) => `${v.label}討論的結論：${v.s}`, en: (v: { label: string; s: string }) => `Conclusion of the ${v.label}: ${v.s}` },
  escEffect: { 'zh-TW': (v: { who: string; s: string }) => `同意後由${v.who}去做：${v.s}`, en: (v: { who: string; s: string }) => `If approved, ${v.who} will do: ${v.s}` },
  escScope: { 'zh-TW': (v: S) => `「${v.s}」這一件`, en: (v: S) => `Only "${v.s}"` },
  escSummary: { 'zh-TW': (v: S) => `會議決議要老闆確認：${v.s}`, en: (v: S) => `Meeting decision needs owner approval: ${v.s}` },
  sentToOwner: { 'zh-TW': '送老闆待確認', en: 'Sent to the owner for approval' },
  notSent: { 'zh-TW': (v: S) => `沒送成：${v.s}`, en: (v: S) => `Not sent: ${v.s}` },
  assigned: { 'zh-TW': (v: N) => `已派，${v.n} 天內`, en: (v: N) => `Assigned, due in ${v.n} day${v.n === 1 ? '' : 's'}` },
  notAssigned: { 'zh-TW': (v: S) => `沒派成：${v.s}`, en: (v: S) => `Not assigned: ${v.s}` },
  fromMeeting: { 'zh-TW': (v: S) => `（來自會議）${v.s}`, en: (v: S) => `(From meeting) ${v.s}` },
  postBackSummary: {
    'zh-TW': (v: S) => `討論會議的總結：\n${v.s}\n（要接著聊就說「繼續討論剛剛那件」）`,
    en: (v: S) => `Discussion meeting summary:\n${v.s}\n(To keep going, say "continue the last discussion")`,
  },
  wrapping: { 'zh-TW': '整理結論中', en: 'Wrapping up' },
  wrapFailedOutcome: { 'zh-TW': '整理失敗', en: 'Wrap-up failed' },
  wrapFailed: {
    'zh-TW': (v: S) => `散會整理失敗：${v.s}。這場沒有派任何待辦，要的話請重開一場。`,
    en: (v: S) => `Wrap-up failed: ${v.s}. No action items were assigned from this meeting; open a new one if needed.`,
  },
  endBy: { 'zh-TW': (v: S) => `${v.s}：散會，請主持人整理結論。`, en: (v: S) => `${v.s}: end the meeting. Host, please wrap up.` },
  endIdle: { 'zh-TW': '會議室超過 30 分鐘沒有人在場，自動散會，主持人整理結論。', en: 'Nobody has been in the room for over 30 minutes, so the meeting ends automatically and the host wraps up.' },
  noSpeech: { 'zh-TW': '（沒有人發言）', en: '(nobody spoke)' },
  recheck: { 'zh-TW': (v: S) => `\n上一版沒過檢查，改掉這些問題：${v.s}`, en: (v: S) => `\nThe last version failed the check. Fix these problems: ${v.s}` },
  problemSep: { 'zh-TW': '；', en: '; ' },
  checkBlocked: { 'zh-TW': '結論沒過品質檢查，請再討論一次', en: 'The conclusion failed the quality check; please discuss again' },
  noWrap: { 'zh-TW': '主持人沒能整理出結論（AI 沒回或額度用完）。', en: 'The host could not produce a conclusion (the AI did not answer or the quota ran out).' },
  noWrapPending: { 'zh-TW': '整場的討論還沒有結論', en: 'The discussion has no conclusion yet' },
  noConclusion: { 'zh-TW': '沒有結論', en: 'No conclusion' },
  noDiscussion: { 'zh-TW': '找不到那場討論會議', en: 'Could not find that discussion meeting' },
  onlyOpener: { 'zh-TW': '只有發起人或決定人可以確認', en: 'Only the person who opened it or a decider can confirm' },
  noDraft: { 'zh-TW': '那場會議沒有待確認的草案（可能已經在會議裡派過了）', en: 'That meeting has no draft waiting for confirmation (it may already have been assigned in the meeting)' },
  draftDropped: { 'zh-TW': '這份草案已經放棄了', en: 'This draft was already dropped' },
  draftDone: { 'zh-TW': '這份草案已經派過了', en: 'This draft was already assigned' },
  dispatched: { 'zh-TW': '已派出', en: 'Assigned' },
  nothingToDispatch: { 'zh-TW': '沒有待辦可以派', en: 'No action items to assign' },
  discussTopic: { 'zh-TW': '討論', en: 'Discussion' },
  prevSummary: { 'zh-TW': (v: { topic: string; s: string }) => `上一場（${v.topic}）的總結：${v.s}`, en: (v: { topic: string; s: string }) => `Summary of the last meeting (${v.topic}): ${v.s}` },
  none: { 'zh-TW': '無', en: 'none' },
  openDiscussion: {
    'zh-TW': (v: { by: string; topic: string; host: string; staff: string }) => `${v.by} 開了討論會議：${v.topic}。主持：${v.host}；出席：${v.staff}。直接說你的想法；說「給結論」或「散會」，主持人就整理結論、把待辦派給負責的同事。`,
    en: (v: { by: string; topic: string; host: string; staff: string }) => `${v.by} opened a discussion meeting: ${v.topic}. Host: ${v.host}; attending: ${v.staff}. Just say what you think; say "conclusion" or "end meeting" and the host will wrap up and assign the action items.`,
  },
  background: {
    'zh-TW': (v: { prev: boolean; s: string }) => `背景（${v.prev ? '上一場會議與 PM 對話' : 'PM 對話'}）：\n${v.s}`,
    en: (v: { prev: boolean; s: string }) => `Background (${v.prev ? 'last meeting and PM conversation' : 'PM conversation'}):\n${v.s}`,
  },
  hostOpen: {
    'zh-TW': (v: { first: string }) => `你是主持人。開場一句說明要討論什麼${v.first ? `，點名${v.first}先說看法` : ''}。`,
    en: (v: { first: string }) => `You are the host. Open with one sentence on what we are discussing${v.first ? `, and ask ${v.first} to share their view first` : ''}.`,
  },
  hostOpenFallback: {
    'zh-TW': (v: { topic: string; first: string }) => `今天討論「${v.topic}」。${v.first ? `請${v.first}先說看法。` : '請直接說你的想法。'}`,
    en: (v: { topic: string; first: string }) => `Today we are discussing "${v.topic}". ${v.first ? `${v.first}, please share your view first.` : 'Please just say what you think.'}`,
  },
  firstSpeak: { 'zh-TW': '主持人點你先說，講你的看法與理由。', en: 'The host asked you to go first. Give your view and reasons.' },
  firstSpeakFallback: { 'zh-TW': '我先看一下相關資料，等一下補充。', en: 'Let me check the relevant data first; I will add more shortly.' },
  noDecisions: { 'zh-TW': '沒有接待確認會議', en: 'No approvals meeting is connected' },
  endNeedsDecider: { 'zh-TW': '散會與整理結論要由決定人說。有想法可以繼續講，我會記下來。', en: 'Only a decider can end the meeting or ask for the conclusion. Keep sharing your thoughts and I will note them.' },
  answerHuman: { 'zh-TW': (v: { by: string; s: string }) => `回答真人剛剛說的（${v.by}：${v.s}）。`, en: (v: { by: string; s: string }) => `Reply to what the person just said (${v.by}: ${v.s}).` },
  noStandupTodos: { 'zh-TW': '上次站會沒有待辦。', en: 'The last standup had no action items.' },
  st_done: { 'zh-TW': '做完了', en: 'done' },
  st_cancelled: { 'zh-TW': '取消', en: 'cancelled' },
  st_blocked: { 'zh-TW': '卡住', en: 'blocked' },
  st_open: { 'zh-TW': '還沒做完', en: 'not done yet' },
  overdue: { 'zh-TW': '、已逾期', en: ', overdue' },
  standupTodos: { 'zh-TW': (v: S) => `上次站會的待辦：\n${v.s}`, en: (v: S) => `Action items from the last standup:\n${v.s}` },
  unknownKind: { 'zh-TW': (v: S) => `不認得的會議種類：${v.s}`, en: (v: S) => `Unknown meeting kind: ${v.s}` },
  queued: { 'zh-TW': '兩間會議室都在用，排隊中（緊急會議優先）', en: 'Both meeting rooms are in use; queued (emergency meetings go first)' },
  teamStart: {
    'zh-TW': (v: { label: string; topic: string; host: string; staff: string }) => `${v.label}開始：${v.topic}。主持：${v.host}；出席：${v.staff}。決定人可以隨時插話。`,
    en: (v: { label: string; topic: string; host: string; staff: string }) => `${v.label} started: ${v.topic}. Host: ${v.host}; attending: ${v.staff}. Deciders can jump in anytime.`,
  },
  openStandup: { 'zh-TW': (v: S) => `你是主持人。開場：先逐一檢查上次站會的待辦做完沒（沒做完的點名問卡在哪），再請大家報告。\n${v.s}`, en: (v: S) => `You are the host. Open by checking each action item from the last standup (for unfinished ones, ask the owner what is blocking them), then ask everyone to report.\n${v.s}` },
  openIdeation: { 'zh-TW': '你是主持人。開場一句：今天帶數據提點子，等一下互相挑戰、投票。', en: 'You are the host. Open with one sentence: today we pitch ideas backed by data, then challenge each other and vote.' },
  openEmergency: { 'zh-TW': '你是主持人。開場一句：說明發生什麼事，請大家先各自查原因，再決定怎麼處理。', en: 'You are the host. Open with one sentence: explain what happened, ask everyone to look into the cause first, then decide how to handle it.' },
  yourData: { 'zh-TW': (v: S) => `你的數據：\n${v.s}`, en: (v: S) => `Your data:\n${v.s}` },
  noData: { 'zh-TW': '（沒有）', en: '(none)' },
  teamStartFallback: { 'zh-TW': (v: S) => `${v.s}開始，請大家照順序說。`, en: (v: S) => `${v.s} started. Please speak in turn.` },
  round: { 'zh-TW': (v: S) => `這一輪：${v.s}`, en: (v: S) => `This round: ${v.s}` },
  noProgress: { 'zh-TW': '我這邊沒有新的進度。', en: 'No new progress on my side.' },
  failedOutcome: { 'zh-TW': '失敗', en: 'Failed' },
  teamFailed: { 'zh-TW': (v: S) => `會議開到一半失敗：${v.s}`, en: (v: S) => `The meeting failed partway: ${v.s}` },
})
