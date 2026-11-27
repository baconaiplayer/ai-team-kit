/**
 * 待確認會議以外的會議（純函式）：討論會議、團隊會議（站會、發想會、緊急會議）、兩間會議室、排隊、散會整理。
 *
 * 全部用同一套會議（同一個會議室、同一個對話框、沒有按鈕、真人說話一定有人回、30 分鐘無人自動散會）：
 *   discussion：PM 對話說「找 X、Y 一起討論」開的；議程只有這一件、PM 對話最近幾則帶進來當背景。
 *     散會（「給結論」「散會」或 30 分鐘沒人在）→ 主持人整理結論與待辦，直接派成任務（帶期限），只有五種授權才建待確認；
 *     總結貼回發起它的那段 PM 對話。老闆離席散的＝不派，結論草案貼回 PM 對話（draftText），老闆說「照這個做」才派。
 *   standup／ideation／emergency：員工照輪次發言、決定人隨時可以插話；最後同一套散會整理。
 *   兩間會議室（ROOMS）：待確認會議全站最多一場；AI 員工可以分身同時出席兩場；真人同一時間只算在一場（presentHere）。
 *   都在用：團隊會議排隊（緊急會議優先，queueOrder），討論會議回 ROOMS_BUSY_TEXT。
 */
import { tr, type Locale } from '../i18n'
import { presentDeciders } from '../owner/deciders'
import { M } from './messages'

export const ROOMS = [1, 2] as const
export const ROOMS_BUSY_TEXT = '兩間會議室都在用。要排隊等其中一場結束，還是先暫停（散會）其中一場？'
export const roomsBusyText = (locale: Locale = 'zh-TW') => tr(M, locale)('roomsBusy')
export class RoomsBusyError extends Error {
  constructor(locale: Locale = 'zh-TW') { super(roomsBusyText(locale)) }
}

export type TeamKind = 'standup' | 'ideation' | 'emergency'
export const TEAM_KINDS: TeamKind[] = ['standup', 'ideation', 'emergency']
export const isTeamKind = (k: string): k is TeamKind => (TEAM_KINDS as string[]).includes(k)
export const MEETING_LABEL: Record<string, string> = { decisions: '待確認會議', discussion: '討論會議', standup: '每日站會', ideation: '發想會', emergency: '緊急會議' }
export const MEETING_LABEL_EN: Record<string, string> = { decisions: 'Approvals meeting', discussion: 'Discussion meeting', standup: 'Daily standup', ideation: 'Ideation meeting', emergency: 'Emergency meeting' }
/** 會議種類的名稱（不認得的種類回 undefined） */
export const meetingLabel = (kind: string, locale: Locale = 'zh-TW'): string | undefined => (locale === 'en' ? MEETING_LABEL_EN : MEETING_LABEL)[kind]

/** 空的會議室（都在用回 null） */
export function freeRoom(used: (number | null | undefined)[]): number | null {
  for (const r of ROOMS) if (!used.includes(r)) return r
  return null
}

/** 這場「在場」的決定人：15 秒內有看這場，而且看這場比看別場還近（真人同一時間只算在一場） */
export function presentHere(here: { name: string; seen_at?: string | null }[], others: { name: string; seen_at?: string | null }[][], now: number, deciders: readonly string[]): string[] {
  const at = (s?: string | null) => (s ? +new Date(s) : 0)
  return presentDeciders(here, now, deciders).filter((name) => {
    const mine = at(here.find((p) => p.name === name)?.seen_at)
    return others.every((ps) => at(ps.find((p) => p.name === name)?.seen_at) <= mine)
  })
}

/** 排隊中的團隊會議誰先開：緊急會議先，其餘照排的先後 */
export function queueOrder<T extends { kind: string; created_at: string }>(rows: T[]): T[] {
  const pri = (k: string) => (k === 'emergency' ? 0 : 1)
  return [...rows].sort((a, b) => pri(a.kind) - pri(b.kind) || +new Date(a.created_at) - +new Date(b.created_at))
}
/** 排超過這麼久的作廢（站會過了當天就沒意義） */
export const QUEUE_STALE_MS = 6 * 3600_000

/** 會議待辦的期限（天 → 小時，1～14 天，沒給 3 天） */
export function dueHoursOf(days: unknown): number {
  const d = Math.round(Number(days))
  return (Number.isFinite(d) && d >= 1 ? Math.min(d, 14) : 3) * 24
}

/** PM 對話說「繼續討論剛剛那件」：抓上一場討論會議 */
export function wantsContinue(text: string): boolean {
  if (/(繼續|接著|再)(討論|聊|開會).{0,6}(剛剛|剛才|上次|之前|那件|那個)|(剛剛|剛才|上次)那(件|個|場).{0,6}(繼續|再)(討論|聊)/.test(text)) return true
  return /\b(continue|resume|keep|pick up)\b.{0,20}\b(the )?(last|previous|earlier|that|same)\b.{0,12}\b(discussion|meeting|topic|one|talk)\b|\b(continue|resume|keep) (discussing|talking about) (that|it|the last one)\b/i.test(text)
}

/** 待辦文字看起來屬於五種授權的哪一種（主持人沒標時的保險；拿不準回 null＝直接派） */
export function sensitiveTextType(text: string): string | null {
  const t = String(text ?? '')
  if (/刪除|刪掉|清空|清資料|永久移除/.test(t) || /\b(delete|remove permanently|wipe|purge|erase)\b/i.test(t)) return 'delete'
  if (/權限|密碼|帳號|金鑰|管理員/.test(t) || /\b(permissions?|passwords?|accounts? access|user accounts?|api keys?|credentials?|admin (access|rights))\b/i.test(t)) return 'permission'
  if (/退款|補償|賠償|封鎖|停權|客人的錢|改規則/.test(t) || /\b(refunds?|compensat\w*|ban|suspend\w*|customers?'? (money|rights)|change the rules)\b/i.test(t)) return 'customer_rights'
  if (/付費|花錢|預算|廣告費|購買|採購|訂閱方案/.test(t) || /\b(pay for|paid (ads?|plan)|spend(ing)? money|ad (spend|budget)|budget|purchase\w*|buy|procure\w*|subscription plan)\b/i.test(t)) return 'spend'
  if (/上架|公開發布|對外發布/.test(t) || /\b(publish\w*|go public|release publicly|launch publicly)\b/i.test(t)) return 'publish'
  return null
}

export type WrapItem = { to: string; title: string; detail: string; dueHours: number; ownerType: string | null }
export type WrapIdea = { title: string; why: string; proposed_by?: string; format?: string }
export type WrapUp = { decision: string; items: WrapItem[]; pending: string; ideas: WrapIdea[] }

/** 主持人整理的 JSON → 結論與待辦（壞掉回 null）；to 只能是出席的員工、最多 5 件 */
export function parseWrapUp(raw: string, members: string[], ownerTypes: readonly string[]): WrapUp | null {
  const m = String(raw ?? '').replace(/```(?:json)?/g, '').match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    const o = JSON.parse(m[0]) as { decision?: unknown; action_items?: unknown; pending?: unknown; ideas?: unknown }
    const decision = String(o.decision ?? '').replace(/\*\*/g, '').trim()
    if (!decision) return null
    const items = (Array.isArray(o.action_items) ? o.action_items : []).slice(0, 5).map((x) => x as Record<string, unknown>)
      .filter((x) => members.includes(String(x.to)) && String(x.title ?? '').trim())
      .map((x) => {
        const title = String(x.title).trim().slice(0, 120), detail = String(x.detail ?? '').slice(0, 400)
        const t = String(x.needs_owner ?? '')
        return { to: String(x.to), title, detail, dueHours: dueHoursOf(x.due_days), ownerType: ownerTypes.includes(t) ? t : sensitiveTextType(`${title} ${detail}`) }
      })
    const ideas = (Array.isArray(o.ideas) ? o.ideas : []).slice(0, 3).map((x) => x as Record<string, unknown>)
      .filter((x) => String(x.title ?? '').trim())
      .map((x) => ({ title: String(x.title).trim().slice(0, 120), why: String(x.why ?? '').slice(0, 300), format: x.format ? String(x.format).slice(0, 40) : undefined, proposed_by: members.includes(String(x.proposed_by)) ? String(x.proposed_by) : undefined }))
    const pending = String(o.pending ?? '').replace(/\*\*/g, '').trim()
    return { decision: decision.slice(0, 400), items, pending: /^(無|沒有|none|n\/a|nothing)?[。.]?$/i.test(pending) ? '' : pending.slice(0, 300), ideas }
  } catch {
    return null
  }
}

/** 散會總結（會議裡的總結＝貼回 PM 對話的那段） */
export function wrapUpText(w: WrapUp, done: { item: WrapItem; result: string }[], nameOf: (id: string) => string, opt: { idle?: boolean; blocked?: string; locale?: Locale } = {}): string {
  const t = tr(M, opt.locale ?? 'zh-TW')
  const lines = [opt.idle ? t('wrapIdle') : '', t('wrapDecision', { s: w.decision })]
  if (opt.blocked) lines.push(t('wrapBlocked', { s: opt.blocked }))
  for (const d of done) lines.push(t('wrapItem', { who: nameOf(d.item.to), title: d.item.title, result: d.result }))
  if (w.pending) lines.push(t('wrapPending', { s: w.pending }))
  return lines.filter(Boolean).join('\n')
}

export const DRAFT_HEAD = '老闆離席，以下尚未確認（待辦都還沒派）：'
export const DRAFT_HEAD_EN = tr(M, 'en')('draftHead')
/** 老闆離席時貼回 PM 對話的那段：結論草案＋建議待辦（都還沒派） */
export function draftText(w: WrapUp, nameOf: (id: string) => string, locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  return [t('draftHead'), t('draftDecision', { s: w.decision }),
    ...w.items.map((x, i) => t('draftItem', { i: i + 1, who: nameOf(x.to), title: x.title, days: Math.round(x.dueHours / 24), owner: !!x.ownerType })),
    w.items.length ? '' : t('draftNoItems'), w.pending ? t('wrapPending', { s: w.pending }) : '',
    t('draftTail')].filter(Boolean).join('\n')
}

/** 主持人整理結論的提示詞（專案名、員工名單由呼叫端帶） */
export function wrapPrompt(p: { project: string; hostName: string; kind: string; topic: string; members: { id: string; name: string }[]; ownerTypes: readonly string[]; context?: string[]; locale?: Locale }): string {
  const locale = p.locale ?? 'zh-TW'
  const t = tr(M, locale)
  const ids = p.members.map((a) => `${a.id}${locale === 'en' ? '=' : '＝'}${a.name}`).join(t('idsSep'))
  return t('wrapPrompt', { project: p.project, host: p.hostName, label: meetingLabel(p.kind, locale) ?? p.kind, topic: p.topic, ids, ideas: p.kind === 'ideation', ownerTypes: p.ownerTypes.join('|'), context: p.context?.length ? p.context.join('\n') : '' })
}

/**
 * 給辦公室畫會議室的資料（docs/office-interface.md「會議室」）：一場一間會議室、誰在、誰在發言、誰在打字、是不是在等老闆回話。
 * 限制版（沒有對話權限的同仁）只給 open、room、kind、參加的員工。
 */
export interface MeetingOfficeView {
  id: string
  room: number | null
  kind: string
  topic: string
  host: string
  attendees: string[]
  /** 也在比較早開的那一場的員工：這一場畫成半透明「分身」（本人在先開的那場） */
  clones: string[]
  /** 在場的真人（15 秒內有看這場、而且這場最近） */
  humans: string[]
  speaking: string | null
  typing: string[]
  waitingOwner: boolean
}

export function meetingOfficeView(m: { id: string; room: number | null; kind: string; topic: string; host: string; attendees: string[]; typing?: string[]; participants?: Record<string, string>; created_at: string },
  last: { speaker: string; kind: string } | null, others: { id: string; host: string; attendees: string[]; participants?: Record<string, string>; created_at: string }[], now: number, presentMs = 15_000): MeetingOfficeView {
  const otherAgents = new Set(others.filter((o) => o.created_at < m.created_at || (o.created_at === m.created_at && o.id < m.id)).flatMap((o) => [o.host, ...o.attendees]))
  const at = (s?: string) => (s ? +new Date(s) : 0)
  const humans = Object.entries(m.participants ?? {}).filter(([name, seen]) => now - at(seen) <= presentMs && others.every((o) => at(o.participants?.[name]) <= at(seen))).map(([n]) => n)
  const attendees = [...new Set([m.host, ...m.attendees])]
  const waitingOwner = !!last && last.speaker !== 'system' && (last.kind === 'conclusion' || (last.kind === 'say' && attendees.includes(last.speaker)))
  return {
    id: m.id, room: m.room, kind: m.kind, topic: m.topic, host: m.host, attendees,
    clones: attendees.filter((a) => otherAgents.has(a)), humans,
    speaking: last && last.kind !== 'system' ? last.speaker : null, typing: m.typing ?? [], waitingOwner,
  }
}
