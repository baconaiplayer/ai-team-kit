/**
 * PM 對話框主動追問還沒回的事：打開對話框時最上面列「你還有 N 件沒回」，只給那個帳號自己的。
 *   ① draft：他發起的討論會議，老闆離席散會、結論草案還沒確認（meeting/kinds.ts draftText）
 *   ② ask：PM 問過他、他還沒回的問題（PM 結案時在 pm_commands.meta 帶 ask_owner＝那一句問題）
 *   ③ decision：待確認（只有決定人看得到），畫面可以收成一行「待確認還有 N 件」
 * 回「第 1 件照做」「第 2 件不用」「那件駁回」就生效（resolve）：草案＝派任務或放棄；PM 問題＝當成回答交回 PM；
 *   待確認＝照決定人規則同意／駁回（跟會議同一支 parseDecisionIntent）。處理完自動從清單拿掉。不推播、不跳通知。
 * 「第 N 件」對的是**上一次列給這個人看的那份清單**（list 時記下來，agent_settings system／pm_pending_shown:<帳號>），
 *   不是回話當下重算的清單：中間有新的待確認進來、順序變了，也不會同意到別件。
 *   沒列過、列超過 30 分鐘、或那一件已經不在了（處理過、過期）→ 不動手，重新列一次請他再說一次。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import { decide, listPending } from '../owner'
import { isDecider } from '../owner/deciders'
import { parseDecisionIntent } from '../meeting/agenda'
import type { MeetingRooms } from '../meeting/rooms'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export const ASK_DAYS = 7
/** 列給他看的清單多久內回「第 N 件」才算數 */
export const SHOWN_TTL_MS = 30 * 60_000
const SHOWN_KEY = (username: string) => `pm_pending_shown:${username}`.slice(0, 200)
type Shown = { at: string; items: Pick<PendingItem, 'n' | 'kind' | 'ref' | 'title'>[] }

export type PendingItem = { n: number; kind: 'draft' | 'ask' | 'decision'; ref: string; title: string; text: string }

const CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩'
const EN_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const EN_ORD: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 }

/**
 * 「第 2 件不用」→ { n: 2, rest: '不用' }；「那件駁回」「這件照做」→ n: 1；不是在回清單回 null。
 * 英文也認（不管專案語言）：「item 2 approve」「#2: no」「no. 3 reject」「the second one approve」「that one approve」
 */
export function parsePendingRef(text: string): { n: number; rest: string } | null {
  const t = text.trim().replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
  const m = /^第\s*([0-9]{1,2}|[一二三四五六七八九十])\s*(件|個|項|則)\s*[：:，,、\s]*([\s\S]*)$/.exec(t)
  if (m) return { n: /\d/.test(m[1]) ? Number(m[1]) : CN[m[1]], rest: m[3].trim() }
  const c = CIRCLED.indexOf(t[0] ?? '')
  if (c >= 0) return { n: c + 1, rest: t.slice(1).replace(/^[：:，,、\s]+/, '') }
  const that = /^(那件|這件|那個|剛剛那件)\s*[：:，,、\s]*([\s\S]+)$/.exec(t)
  if (that && parseDecisionIntent(that[2]).kind !== 'none') return { n: 1, rest: that[2].trim() }
  const en = /^(?:item|no\.|number|#)\s*#?\s*([0-9]{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b\s*[:：,，.\-)\s]*([\s\S]*)$/i.exec(t)
  if (en) { const k = en[1].toLowerCase(); return { n: /\d/.test(k) ? Number(k) : EN_NUM[k], rest: en[2].trim() } }
  const ord = /^(?:the\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|([0-9]{1,2})(?:st|nd|rd|th))\s+(?:one|item)\b\s*[:：,，.\-\s]*([\s\S]*)$/i.exec(t)
  if (ord) return { n: ord[2] ? Number(ord[2]) : EN_ORD[ord[1].toLowerCase()], rest: ord[3].trim() }
  const thatEn = /^(?:that|this|the) (?:one|item)\s*[:：,，.\-\s]*([\s\S]+)$/i.exec(t)
  if (thatEn && parseDecisionIntent(thatEn[1]).kind !== 'none') return { n: 1, rest: thatEn[1].trim() }
  return null
}

/** 清單的標題文字（畫面最上面那一行） */
export function pendingHeadline(items: PendingItem[], locale: Locale = 'zh-TW'): string {
  if (!items.length) return ''
  const dec = items.filter((x) => x.kind === 'decision').length
  return tr(M, locale)('headline', { n: items.length, dec })
}

export type PendingResolve =
  /** 已經處理，把 reply 寫成一則對話（不交給 PM） */
  | { handled: true; reply: string }
  /** 交給 PM 回答（text 是改寫過、帶前文的指令） */
  | { handled: false; text: string }

export interface PmPendingOptions {
  core: AgentCore
  rooms?: MeetingRooms
  now?: () => Date
  target?: string
}

export function createPmPending(o: PmPendingOptions) {
  const core = o.core
  const store = core.store
  const now = o.now ?? (() => new Date())
  const target = o.target ?? 'pm'
  const locale = core.project.locale
  const t = tr(M, locale)
  // 標題前後綴：兩種語言都拿得掉（清單可能是換語言之前列的）
  const DRAFT_TAIL = /的結論草案還沒確認$| not confirmed yet$/
  const ASK_HEAD = /^PM 問你：|^PM asked you: /

  /** 列給這個人看（記下這份清單，之後的「第 N 件」照它對） */
  async function list(username: string): Promise<PendingItem[]> {
    const items = await build(username)
    const shown: Shown = { at: now().toISOString(), items: items.map(({ n, kind, ref, title }) => ({ n, kind, ref, title })) }
    await store.setSetting('system', SHOWN_KEY(username), shown as never, 'pm_pending')
    return items
  }

  /** 重新列一次（記下來），附一句為什麼 */
  async function reshow(username: string, why: string): Promise<PendingResolve | null> {
    const items = await list(username)
    if (!items.length) return { handled: true, reply: t('nothingLeft', { s: why }) }
    return { handled: true, reply: t('reshow', { why, list: items.map((x) => t('listLine', { n: x.n, title: x.title })).join('\n') }) }
  }

  async function build(username: string): Promise<PendingItem[]> {
    const out: Omit<PendingItem, 'n'>[] = []
    if (o.rooms) for (const d of await o.rooms.openDrafts(username)) out.push({ kind: 'draft', ref: d.meeting.id, title: t('draftTitle', { s: d.meeting.topic }), text: d.text.slice(0, 600) })
    const since = new Date(now().getTime() - ASK_DAYS * 86_400_000).toISOString()
    for (const c of await store.pmHistory(username, { limit: 30, target })) {
      const meta = c.meta ?? {}
      if (c.created_at < since || !meta.ask_owner || meta.ask_answered_at) continue
      out.push({ kind: 'ask', ref: String(c.id), title: t('askTitle', { s: String(meta.ask_owner).slice(0, 120) }), text: String(c.reply ?? '').slice(0, 400) })
    }
    if (isDecider(core.project.deciders, username)) for (const d of await listPending(core)) out.push({ kind: 'decision', ref: d.id, title: d.title, text: d.why.slice(0, 300) })
    return out.map((x, i) => ({ ...x, n: i + 1 }))
  }

  /** 回「第 N 件 …」。回 null＝不是在回清單，照一般指令送 PM */
  async function resolve(text: string, p: { username: string }): Promise<PendingResolve | null> {
    const ref = parsePendingRef(text)
    if (!ref) return null
    const shown = ((await store.getSetting('system', SHOWN_KEY(p.username)))?.value ?? null) as Shown | null
    const fresh = await build(p.username)
    if (!shown || !Array.isArray(shown.items) || now().getTime() - Date.parse(shown.at) > SHOWN_TTL_MS) {
      if (!fresh.length) return null
      return reshow(p.username, shown ? t('stale') : '')
    }
    const picked = shown.items.find((x) => x.n === ref.n)
    if (!picked) return shown.items.length ? { handled: true, reply: t('noSuchItem', { n: ref.n, len: shown.items.length }) } : (fresh.length ? reshow(p.username, '') : null)
    // 照上次列給他看的那一件（kind＋ref）找；已經不在了（處理過、過期）就不動手
    const it = fresh.find((x) => x.kind === picked.kind && x.ref === picked.ref)
    if (!it) return reshow(p.username, t('gone', { n: ref.n, title: picked.title }))
    const intent = parseDecisionIntent(ref.rest)
    if (it.kind === 'draft') {
      if (!o.rooms) return { handled: true, reply: t('noRooms') }
      if (intent.kind === 'approve') {
        const r = await o.rooms.confirmDraft(it.ref, p.username)
        return { handled: true, reply: r.ok ? t('draftSent', { s: (r.results ?? []).map((x) => t('draftSentItem', { title: x.title, result: x.result })).join('\n') || t('noItems') }) : r.message }
      }
      if (intent.kind === 'reject' || intent.kind === 'skip') {
        await o.rooms.dropDraft(it.ref, p.username)
        return { handled: true, reply: t('draftDropped', { s: it.title.replace(DRAFT_TAIL, '') }) }
      }
      if (intent.kind === 'continue') return { handled: false, text: t('continueDraft', { s: it.ref }) }
      return { handled: false, text: t('reviseDraft', { ref: it.ref, rest: ref.rest, text: it.text }) }
    }
    if (it.kind === 'ask') {
      const c = await store.getPmCommand(Number(it.ref))
      if (c) await store.updatePmCommand(c.id, { meta: toJson({ ...(c.meta ?? {}), ask_answered_at: now().toISOString() }) as never })
      return { handled: false, text: t('askAnswer', { q: it.title.replace(ASK_HEAD, ''), rest: ref.rest }) }
    }
    if (!isDecider(core.project.deciders, p.username)) return { handled: true, reply: t('onlyDecider') }
    const action = intent.kind === 'approve' ? 'approve' : intent.kind === 'reject' ? 'reject' : intent.kind === 'revise' ? 'revise' : null
    if (!action) return { handled: true, reply: t('askAction', { s: it.title }) }
    const open = await store.getOpenMeeting()
    if (open && (open.agenda as { decision_id: string; status: string }[]).some((a) => a.decision_id === it.ref && !['approved', 'rejected', 'revise', 'skipped', 'outside'].includes(a.status))) {
      return { handled: true, reply: t('inMeeting') }
    }
    const r = await decide(core, it.ref, action, action === 'approve' ? '' : 'reason' in intent ? intent.reason : '', p.username)
    const act = action === 'approve' ? t('actApprove') : action === 'reject' ? t('actReject') : t('actRevise')
    return { handled: true, reply: t('decided', { ok: r.ok, title: it.title, act, msg: r.message }) }
  }

  return { list, resolve, headline: async (username: string) => pendingHeadline(await list(username), locale) }
}

export type PmPending = ReturnType<typeof createPmPending>
