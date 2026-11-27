/** 員工記憶、決定紀錄、產出檢查給人看（與給 AI 看）的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type S = string

export const M = defineMessages({
  // ── 產出檢查（checkOutput.ts） ──
  forbidden: {
    'zh-TW': (v: { w: S; code: S; rule: S }) => `用了禁用詞「${v.w}」（決定 ${v.code}：${v.rule}）`,
    en: (v: { w: S; code: S; rule: S }) => `Uses the forbidden word "${v.w}" (decision ${v.code}: ${v.rule})`,
  },
  regexHit: {
    'zh-TW': (v: { m: S; code: S; rule: S }) => `出現「${v.m}」（決定 ${v.code}：${v.rule}）`,
    en: (v: { m: S; code: S; rule: S }) => `Contains "${v.m}" (decision ${v.code}: ${v.rule})`,
  },
  checkerNeedsName: { 'zh-TW': '檢查器要有名字', en: 'A checker needs a name' },
  readDecisionsFailed: { 'zh-TW': (v: { e: S }) => `讀決定紀錄失敗：${v.e}`, en: (v: { e: S }) => `Could not read the decision records: ${v.e}` },
  checkerFailed: { 'zh-TW': (v: { name: S; e: S }) => `檢查器「${v.name}」出錯：${v.e}`, en: (v: { name: S; e: S }) => `Checker "${v.name}" failed: ${v.e}` },

  // ── 決定紀錄（decisions.ts） ──
  decRule: { 'zh-TW': (v: { file: S }) => `${v.file}：rule 要 4 字以上`, en: (v: { file: S }) => `${v.file}: rule must be at least 4 characters` },
  decDate: { 'zh-TW': (v: { file: S }) => `${v.file}：date 要是 YYYY-MM-DD`, en: (v: { file: S }) => `${v.file}: date must be YYYY-MM-DD` },
  decRegex: { 'zh-TW': (v: { file: S; r: S }) => `${v.file}：check.regex 寫錯：${v.r}`, en: (v: { file: S; r: S }) => `${v.file}: invalid check.regex: ${v.r}` },

  // ── 記憶（pure.ts） ──
  piiDropped: { 'zh-TW': '（內容含個資，已省略）', en: '(contains personal data, omitted)' },
  lNeededTool: {
    'zh-TW': (v: { t: S; s: S }) => `「${v.t}」這類任務現有工具做不到，要先請技術長補工具（${v.s}）`,
    en: (v: { t: S; s: S }) => `Tasks like "${v.t}" can't be done with current tools; ask the CTO for a tool first (${v.s})`,
  },
  lHanded: {
    'zh-TW': (v: { t: S }) => `「${v.t}」不是自己做得完的，被營運長改派給別人；下次先看誰的工具做得到再派`,
    en: (v: { t: S }) => `"${v.t}" was not something I could finish alone and the COO reassigned it; next time check whose tools can do it and assign it to them`,
  },
  lNotOwner: {
    'zh-TW': (v: { t: S }) => `「${v.t}」這種事不用送老闆，自己處理或派給做得到的人（老闆：錢以外不要問）`,
    en: (v: { t: S }) => `Things like "${v.t}" don't go to the owner; handle it yourself or assign it to someone who can (owner: only ask about money)`,
  },
  lCheckBlocked: {
    'zh-TW': (v: { t: S; s: S }) => `「${v.t}」的產出沒通過檢查（${v.s}）；下次寫之前先對照現況與決定紀錄`,
    en: (v: { t: S; s: S }) => `The output for "${v.t}" failed the check (${v.s}); next time compare with reality and the decision records before writing`,
  },
  lFailedThenOk: {
    'zh-TW': (v: { t: S; e: S }) => `「${v.t}」第一次失敗（${v.e}），重試才成功；遇到同樣的錯先照第二次的做法`,
    en: (v: { t: S; e: S }) => `"${v.t}" failed the first time (${v.e}) and only worked on retry; on the same error, go straight to the second approach`,
  },
  lToolBuilt: {
    'zh-TW': (v: { t: S }) => `「${v.t}」缺的工具技術長補好了，之後同類任務可以直接用自己的工具做`,
    en: (v: { t: S }) => `The CTO built the tool "${v.t}" was missing; similar tasks can now be done with my own tools`,
  },
  lRerouted: {
    'zh-TW': (v: { t: S }) => `「${v.t}」要派給做得到的同事才做完；下次直接派給他`,
    en: (v: { t: S }) => `"${v.t}" only got done after assigning it to a colleague who could do it; next time assign it to them directly`,
  },

  // ── 記憶（memory.ts） ──
  rNeededTool: { 'zh-TW': '工具做不到，請技術長補工具', en: 'tools could not do it; asked the CTO for a tool' },
  rHanded: { 'zh-TW': '被營運長改派給別人', en: 'the COO reassigned it to someone else' },
  rNotOwner: { 'zh-TW': '本來想送老闆，被擋回來（不屬於老闆要決定的事）', en: 'tried to send it to the owner but was blocked (not something the owner decides)' },
  rFailedThenOk: { 'zh-TW': '第一次失敗、重試才成功', en: 'failed the first time, worked on retry' },
  rToolBuilt: { 'zh-TW': '技術長補好工具後才做完', en: 'done only after the CTO built a tool' },
  rRerouted: { 'zh-TW': '派給做得到的同事才做完', en: 'done after assigning it to a colleague who could do it' },
  rCheckBlocked: { 'zh-TW': '產出沒通過檢查、沒有發出去', en: 'output failed the check and was not sent' },
  reasonSep: { 'zh-TW': '、', en: ', ' },
  learnFacts: {
    'zh-TW': (v: { type: S; title: S; what: S; result: S; last: S }) =>
      [`任務類型：${v.type}`, `標題：${v.title}`, `發生了什麼：${v.what}`, `結果：${v.result}`, v.last ? `上一次的錯誤：${v.last}` : ''].filter(Boolean).join('\n'),
    en: (v: { type: S; title: S; what: S; result: S; last: S }) =>
      [`Task type: ${v.type}`, `Title: ${v.title}`, `What happened: ${v.what}`, `Result: ${v.result}`, v.last ? `Previous error: ${v.last}` : ''].filter(Boolean).join('\n'),
  },
  learnSystem: {
    'zh-TW': (v: { agent: S }) => `你是 AI 團隊的員工（${v.agent}），剛處理完一張任務。從這次經驗寫 0～2 句「下次會用得到的心得」，給自己以後看。
規則：每句 80 字內、具體（遇到什麼→怎麼做）、繁體中文台灣用語、不用 emoji；不要寫人名、電話、信箱、單號、任何編號；沒有值得記的就回空陣列。
kind：lesson 教訓｜fact 事實｜preference 老闆偏好｜pitfall 踩過的坑。tags 寫 1～3 個英文小寫關鍵字。
只回 JSON：{"memories":[{"kind":"lesson","text":"…","tags":["…"]}]}`,
    en: (v: { agent: S }) => `You are an agent on an AI team (${v.agent}) and just finished a task. From this experience, write 0-2 short notes you will find useful next time, for your future self.
Rules: each note under 30 words, concrete (what happened -> what to do), plain English, no emoji; no names, phone numbers, emails, order numbers or any ids; if nothing is worth remembering, return an empty array.
kind: lesson | fact | preference (the owner's preference) | pitfall. tags: 1-3 lowercase English keywords.
Reply with JSON only, in English: {"memories":[{"kind":"lesson","text":"…","tags":["…"]}]}`,
  },
  aiFailed: { 'zh-TW': '失敗', en: 'failed' },
  ownerRejected: {
    'zh-TW': (v: { what: S; note?: S | null }) => `老闆駁回過「${v.what}」${v.note ? `，原因：${v.note}` : ''}；同樣的事先想清楚再提`,
    en: (v: { what: S; note?: S | null }) => `The owner rejected "${v.what}"${v.note ? `, reason: ${v.note}` : ''}; think it through before proposing the same thing again`,
  },
  ownerModified: {
    'zh-TW': (v: { what: S; keys?: S | null }) => `老闆同意「${v.what}」時改了${v.keys ? `「${v.keys}」` : '參數'}；下次照老闆改過的方向提`,
    en: (v: { what: S; keys?: S | null }) => `The owner approved "${v.what}" but changed ${v.keys ? `"${v.keys}"` : 'the parameters'}; next time propose it the way the owner changed it`,
  },
  keySep: { 'zh-TW': '、', en: ', ' },
  ctxDecisions: { 'zh-TW': (v: { lines: S }) => `老闆定下的規則（一定照做）：\n${v.lines}`, en: (v: { lines: S }) => `Rules set by the owner (always follow):\n${v.lines}` },
  ctxMemories: { 'zh-TW': (v: { lines: S }) => `你以前學到的事：\n${v.lines}`, en: (v: { lines: S }) => `Things you learned before:\n${v.lines}` },
  memLine: { 'zh-TW': (v: { label: S; text: S }) => `- 【${v.label}】${v.text}`, en: (v: { label: S; text: S }) => `- [${v.label}] ${v.text}` },
  tidyWhy: { 'zh-TW': (v: { agent: S }) => `員工 ${v.agent} 做事時學到、每週整理標成通用`, en: (v: { agent: S }) => `Learned by agent ${v.agent} on the job; marked generic in the weekly tidy-up` },
})
