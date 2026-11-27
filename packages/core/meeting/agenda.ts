/**
 * 老闆會議的純邏輯（一場會議討論所有待確認）。
 *
 * 會議對話框裡**沒有任何按鈕**，決定、跳過、再討論、要結論、散會全用講的（parseDecisionIntent；拿不準的才問 AI，intentFromJson）。
 * 主持人一件一件帶：介紹＋建議 → 人問、討論 → 停下來出結論（建議同意／不同意＋理由＋風險）並問一句 ASK_DECISION →
 * 決定人用講的回。「繼續討論」之後要有真人新的發言才再出結論，而且不准出一張跟上一張很像的（isRepeatConclusion）。
 * 按鈕只在會議外的待確認清單。
 * 給人看的字在 ./messages.ts（zh-TW／en）；解析真人的話兩種語言都認。
 */
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export type ItemStatus = 'todo' | 'discussing' | 'continue' | 'approved' | 'rejected' | 'revise' | 'skipped' | 'outside'
export interface AgendaItem {
  decision_id: string
  title: string
  why: string
  effect: string
  scope: string
  type: string
  staff: string[]
  status: ItemStatus
  result?: string | null
  /** 投票與決定紀錄 */
  record?: {
    votes?: Record<string, { action: 'approve' | 'reject' | 'revise'; at: string; note?: string }>
    decided_by?: string[]
    present?: string[]
    /** AI 判讀出來的決定：等這位決定人明講確認才算 */
    confirm?: { by: string; action: 'approve' | 'reject' | 'revise'; note: string; at: string } | null
    /** 搶到執行權的那一刻（同一件只執行一次） */
    executing?: { at: string; action: string } | null
  } | null
}
export interface DecisionLike { id: string; title: string; why: string; effect: string; scope: string; type: string; agent?: { id: string } }

export const DONE: ItemStatus[] = ['approved', 'rejected', 'revise', 'skipped', 'outside']
export const isDone = (s: ItemStatus) => DONE.includes(s)
export const ITEM_STATUS_ZH: Record<ItemStatus, string> = { todo: '未討論', discussing: '討論中', continue: '繼續討論', approved: '同意', rejected: '駁回', revise: '改完再議', skipped: '跳過', outside: '已在會外處理' }
export const ITEM_STATUS_EN: Record<ItemStatus, string> = { todo: 'Not discussed', discussing: 'Discussing', continue: 'Discuss more', approved: 'Approved', rejected: 'Rejected', revise: 'Revise and resubmit', skipped: 'Skipped', outside: 'Handled outside the meeting' }
export const itemStatusLabel = (s: ItemStatus, locale: Locale = 'zh-TW') => (locale === 'en' ? ITEM_STATUS_EN : ITEM_STATUS_ZH)[s]

export const toItem = (d: DecisionLike): AgendaItem => ({ decision_id: d.id, title: d.title, why: d.why, effect: d.effect, scope: d.scope, type: d.type, staff: d.agent ? [d.agent.id] : [], status: 'todo', result: null, record: null })
export const buildAgenda = (pending: DecisionLike[]): AgendaItem[] => pending.map(toItem)

/** 會議中新進來的待確認接在最後；已經不在清單裡（會外處理、過期）的標 outside */
export function mergeAgenda(agenda: AgendaItem[], pending: DecisionLike[], locale: Locale = 'zh-TW'): { agenda: AgendaItem[]; added: AgendaItem[] } {
  const ids = new Set(pending.map((p) => p.id))
  const have = new Set(agenda.map((a) => a.decision_id))
  const next = agenda.map((a) => (!isDone(a.status) && !ids.has(a.decision_id) ? { ...a, status: 'outside' as const, result: a.result ?? tr(M, locale)('outsideResult') } : a))
  const added = pending.filter((p) => !have.has(p.id)).map(toItem)
  return { agenda: [...next, ...added], added }
}

export function currentIndex(agenda: AgendaItem[], pos: number): number {
  for (let i = Math.max(0, pos); i < agenda.length; i++) if (!isDone(agenda[i].status)) return i
  for (let i = 0; i < agenda.length; i++) if (!isDone(agenda[i].status)) return i
  return -1
}

export type IntentKind = 'approve' | 'reject' | 'revise' | 'skip' | 'end' | 'continue' | 'conclude'
export type DecisionIntent = { kind: IntentKind; reason: string } | { kind: 'none' } | { kind: 'unsure' }

/** 否定＋決定字（「不要駁回」「別同意」）：意思可能相反，交給 AI 判斷 */
const NEG_DECIDE = /(不要|別|不用|不必|先不要|不能|不准|沒有要|還不要|不是要)(駁回|拒絕|否決|同意|核准|通過|批准|照做|照建議|照這個做)/
const REJECT_STRONG = /駁回|否決|退件|先不做|不要做|不做了|不批|等.{1,30}(再說|再提|再議|再做|再來|再送|再談|再開)/
const APPROVE_STRONG = /照(剛剛|剛才|主持人|你|你們)?的?建議(做|走|辦)?|就照這樣(做|辦)?|照這個做|照做|就做吧|(ok|OK|Ok)\s*就做|批准|核准|這件同意|同意這件|放行|准了/
const REJECT_WEAK = /不同意|拒絕|不通過|先不要|擱置|不行|不要|不用|放棄/
const APPROVE_WEAK = /同意|可以做|可以上|做吧|上吧|通過/
const HEDGE = /但|可是|不過|如果|除非|只是/

// 英文（不管專案語言都認）：比對小寫、去標點、保留空白的那份
const EN_REVISE = /\b(revise(?: and resubmit)?|send (?:it )?back(?: for (?:changes|revision))?|rework(?: it)?)\b[\s:,.-]*(.*)$/i
const EN_CONCLUDE = /^(?:give (?:me |us )?(?:a |the |your )?conclusion|conclusion|conclude|so what do you (?:recommend|suggest)|what do you (?:recommend|suggest)|what'?s your (?:recommendation|advice)|your recommendation)\b|\b(?:give (?:me |us )?(?:a |the |your )?conclusion|what do you recommend)\b/
const EN_END = /\b(end (?:the |this )?meeting|meeting (?:is )?over|adjourn(?:ed)?|wrap (?:it |this )?up|that'?s (?:it|all) for today|let'?s stop (?:here|for today)|close (?:the |this )?meeting)\b/
const EN_SKIP = /\bskip\b/
const EN_SKIP_SHORT = /\b(next (?:item|one)|later|another time|come back to (?:it|this))\b/
const EN_CONTINUE = /\b((?:discuss|talk|think)(?: about)?(?: it| this)? (?:more|further|a bit more|some more)|keep (?:discussing|talking)|continue (?:the )?(?:discussion|discussing)|more discussion|not (?:ready|decided) yet|don'?t decide yet|let'?s discuss)\b/
const EN_WAIT_UNTIL = /\bwait (?:until|till)\b/
const EN_NEG_DECIDE = /\b(don'?t|do not|not|never|no need to|shouldn'?t|no reason to)\s+(approve|reject|decline|deny|go ahead|veto)\b/
const EN_REJECT_STRONG = /\b(reject(?:ed)?|decline[d]?|deny|denied|veto(?:ed)?|don'?t do (?:it|this)|do not do (?:it|this)|not doing (?:it|this)|wait (?:until|till)\b.{1,40})/
const EN_APPROVE_STRONG = /\b(approve[d]?|go ahead|do it|ship it|as (?:you )?recommended|follow (?:the|your) recommendation|let'?s do (?:it|this)|green ?light|sign off)\b/
const EN_REJECT_WEAK = /\b(no|nope|not now|hold off|drop it|not ok(?:ay)?|disagree)\b/
const EN_APPROVE_WEAK = /\b(yes|yep|yeah|ok(?:ay)?|sure|agree[d]?|fine|lgtm|sounds good)\b/
const EN_HEDGE = /\b(but|however|if|unless|though|except)\b/
/** 拿掉會讓「同意」誤判的英文否定片語（disagree、not ok、don't do it） */
const enNoNeg = (s: string) => s.replace(/disagree|not ok(?:ay)?|don'?t do (?:it|this)|do not do (?:it|this)|not doing (?:it|this)/g, '_')

/** 決定人說的一句話是不是在做決定（純函式）。unsure＝規則拿不準 */
export function parseDecisionIntent(text: string): DecisionIntent {
  const t = text.trim()
  if (!t) return { kind: 'none' }
  const reason = t.replace(/\s+/g, ' ').slice(0, 200)
  const bare = t.replace(/[\s。．.！!～~，,、：:；;「」『』]/g, '')
  const low = t.toLowerCase().replace(/[’‘]/g, "'").replace(/[.!?~,;:"]+/g, ' ').replace(/\s+/g, ' ').trim()
  const latin = !/[㐀-鿿]/.test(t)
  const rev = /(改完再議|退回修改|改好再(提|議|送))[：:，,\s]*(.*)$/.exec(t)
  if (rev) return { kind: 'revise', reason: (rev[3] ?? '').trim().length >= 2 ? rev[3].trim().slice(0, 300) : reason }
  const revEn = EN_REVISE.exec(t)
  if (revEn && !/\b(don'?t|do not|no need to) (revise|send|rework)/i.test(t)) return { kind: 'revise', reason: (revEn[2] ?? '').trim().length >= 2 ? revEn[2].trim().slice(0, 300) : reason }
  if (/給(我|個|出)?結論|結論呢|做個結論|那就這樣吧?$|^就這樣吧?$|你們的建議呢|建議是什麼/.test(bare) || EN_CONCLUDE.test(low)) return { kind: 'conclude', reason: '' }
  if (/散會|結束會議|會議結束|今天(先)?(到這|這樣)/.test(bare) || EN_END.test(low)) return { kind: 'end', reason: '' }
  const short = latin ? low.split(' ').filter(Boolean).length <= 5 : bare.length <= 12
  if (/跳過|略過/.test(bare) || EN_SKIP.test(low) || (short && (/下一件|下一個|晚點再說|之後再說|改天再(談|說)/.test(bare) || EN_SKIP_SHORT.test(low)))) return { kind: 'skip', reason: '' }
  if ((/(再|繼續)(討論|聊|談|想想)|還要(討論|想)|先別決定|不急著決定/.test(bare) && !/等.{1,30}再/.test(bare)) || (EN_CONTINUE.test(low) && !EN_WAIT_UNTIL.test(low))) return { kind: 'continue', reason: '' }
  const question = /[？?]|嗎|呢$/.test(t)
  if (NEG_DECIDE.test(bare) || EN_NEG_DECIDE.test(low)) return { kind: 'unsure' }
  const noNeg = bare.replace(/不同意/g, '＿')
  const lowNoNeg = enNoNeg(low)
  const lowNoYes = low.replace(/\bno (?:problem|worries|objections?)\b/g, '_')
  const rejS = REJECT_STRONG.test(bare) || EN_REJECT_STRONG.test(low), appS = APPROVE_STRONG.test(noNeg) || EN_APPROVE_STRONG.test(lowNoNeg)
  const rejWeak = REJECT_WEAK.test(bare) || EN_REJECT_WEAK.test(lowNoYes)
  const appWeak = APPROVE_WEAK.test(noNeg) || EN_APPROVE_WEAK.test(lowNoNeg) || /\bno (?:problem|worries|objections?)\b/.test(low)
  const rejW = short && rejWeak, appW = short && appWeak
  const rej = rejS || rejW, app = appS || appW
  if (!rej && !app) {
    if (!question && (rejWeak || appWeak)) return { kind: 'unsure' }
    return { kind: 'none' }
  }
  if (question) return rejS || appS ? { kind: 'unsure' } : { kind: 'none' }
  if (rej && app) return rejS && !appS ? { kind: 'reject', reason } : appS && !rejS ? { kind: 'approve', reason } : { kind: 'unsure' }
  if ((HEDGE.test(bare) || EN_HEDGE.test(low)) && !(rejS || appS)) return { kind: 'unsure' }
  return rej ? { kind: 'reject', reason } : { kind: 'approve', reason }
}

/** AI 判讀的決定要等確認這麼久（過了就當沒問過） */
export const CONFIRM_TTL_MS = 10 * 60_000
/** 主持人問「我理解你是要同意，確定嗎？」之後的明講確認 */
export function isConfirmYes(text: string): boolean {
  const bare = String(text ?? '').replace(/[\s。．.！!～~，,、：:；;「」『』'’]/g, '')
  if (/^(確定|確認|對|對的|是|是的|沒錯|沒問題|好|好的|yes|ok)(同意|要同意|執行)?(吧|啊|喔|呀)?$/i.test(bare)) return true
  return /^(yes|yep|yeah|sure|confirm|confirmed|correct|right|thatsright|ok|okay|goahead|yesplease)(approve|approveit|doit|goahead|please|imsure)?$/i.test(bare)
}

/** AI 回的 {"decide":…,"reason":…}；壞掉或不認得一律 none（當一般發言） */
export function intentFromJson(raw: string, text: string): DecisionIntent {
  try {
    const j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') as { decide?: string; reason?: string }
    const k = j.decide as IntentKind
    if (!['approve', 'reject', 'revise', 'skip', 'end', 'continue', 'conclude'].includes(k)) return { kind: 'none' }
    return { kind: k, reason: (String(j.reason ?? '').trim() || text.trim()).slice(0, 200) }
  } catch {
    return { kind: 'none' }
  }
}

export function textSimilarity(a: string, b: string): number {
  const grams = (s: string) => { const x = s.replace(/[\s。，、,.！!？?：:（）()「」]/g, ''); const out: string[] = []; for (let i = 0; i < x.length - 1; i++) out.push(x.slice(i, i + 2)); return out }
  const A = grams(a), B = grams(b)
  if (!A.length || !B.length) return a.trim() === b.trim() ? 1 : 0
  const pool = new Map<string, number>()
  for (const g of B) pool.set(g, (pool.get(g) ?? 0) + 1)
  let hit = 0
  for (const g of A) { const n = pool.get(g) ?? 0; if (n > 0) { hit++; pool.set(g, n - 1) } }
  return (2 * hit) / (A.length + B.length)
}

export interface Conclusion { recommend: 'approve' | 'reject' | null; reason: string; risk: string }
export const REPEAT_SIMILARITY = 0.6
export function isRepeatConclusion(prev: Partial<Conclusion> | null | undefined, next: Conclusion): boolean {
  if (!prev) return false
  return (prev.recommend ?? null) === next.recommend && textSimilarity(String(prev.reason ?? ''), next.reason) >= REPEAT_SIMILARITY
}

/** 結論之後主持人一定問這句（沒有按鈕，老闆用講的回） */
export const ASK_DECISION = '要同意、駁回，還是再討論？'
export const askDecision = (locale: Locale = 'zh-TW') => tr(M, locale)('askDecision')
/** 最後一則訊息停這麼久才出結論 */
export const CONCLUDE_IDLE_MS = 15_000
/** 會議室這麼久沒有真人在場就自動散會（沒決定的回待確認） */
export const IDLE_CLOSE_MS = 30 * 60_000

export function parseConclusion(raw: string, locale: Locale = 'zh-TW'): Conclusion {
  const noAdvice = tr(M, locale)('noAdvice')
  try {
    const j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') as { recommend?: string; reason?: string; risk?: string }
    const rec = j.recommend === 'approve' || j.recommend === 'reject' ? j.recommend : null
    const risk = String(j.risk ?? '').trim()
    return { recommend: rec, reason: String(j.reason ?? '').trim().slice(0, 160) || (rec ? '' : noAdvice), risk: /^(無|沒有|none|n\/a|no risks?)?[。.]?$/i.test(risk) ? '' : risk.slice(0, 160) }
  } catch {
    return { recommend: null, reason: noAdvice, risk: '' }
  }
}

export function conclusionText(c: Conclusion, locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  const head = c.recommend === 'approve' ? t('recApprove') : c.recommend === 'reject' ? t('recReject') : t('recNone')
  return [`${head}${c.reason ? `${t('colon')}${c.reason}` : ''}`, c.risk ? t('riskLine', { s: c.risk }) : '', t('askDecision')].filter(Boolean).join('\n')
}

export function introText(item: AgendaItem, i: number, n: number, locale: Locale = 'zh-TW'): string {
  return tr(M, locale)('intro', { i: i + 1, n, title: item.title, why: item.why, effect: item.effect, scope: item.scope })
}

export function summaryText(agenda: AgendaItem[], locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  const pick = (s: ItemStatus) => agenda.filter((a) => a.status === s)
  const line = (label: string, list: AgendaItem[], withResult = false) => (list.length ? t('sumLine', { label, n: list.length, list: list.map((a) => `${a.title}${withResult && a.result ? t('sumResult', { s: a.result }) : ''}`).join(t('sumSep')) }) : '')
  const lines = [line(t('sumApproved'), pick('approved'), true), line(t('sumRejected'), pick('rejected')), line(t('sumRevise'), pick('revise'), true), line(t('sumSkipped'), pick('skipped')), line(t('sumOutside'), pick('outside'))].filter(Boolean)
  return `${t('sumHead')}\n${lines.join('\n') || t('sumNone')}`
}
