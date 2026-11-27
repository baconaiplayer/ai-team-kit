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

export const ASK_DAYS = 7
/** 列給他看的清單多久內回「第 N 件」才算數 */
export const SHOWN_TTL_MS = 30 * 60_000
const SHOWN_KEY = (username: string) => `pm_pending_shown:${username}`.slice(0, 200)
type Shown = { at: string; items: Pick<PendingItem, 'n' | 'kind' | 'ref' | 'title'>[] }

export type PendingItem = { n: number; kind: 'draft' | 'ask' | 'decision'; ref: string; title: string; text: string }

const CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩'

/** 「第 2 件不用」→ { n: 2, rest: '不用' }；「那件駁回」「這件照做」→ n: 1；不是在回清單回 null */
export function parsePendingRef(text: string): { n: number; rest: string } | null {
  const t = text.trim().replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
  const m = /^第\s*([0-9]{1,2}|[一二三四五六七八九十])\s*(件|個|項|則)\s*[：:，,、\s]*([\s\S]*)$/.exec(t)
  if (m) return { n: /\d/.test(m[1]) ? Number(m[1]) : CN[m[1]], rest: m[3].trim() }
  const c = CIRCLED.indexOf(t[0] ?? '')
  if (c >= 0) return { n: c + 1, rest: t.slice(1).replace(/^[：:，,、\s]+/, '') }
  const that = /^(那件|這件|那個|剛剛那件)\s*[：:，,、\s]*([\s\S]+)$/.exec(t)
  if (that && parseDecisionIntent(that[2]).kind !== 'none') return { n: 1, rest: that[2].trim() }
  return null
}

/** 清單的標題文字（畫面最上面那一行） */
export function pendingHeadline(items: PendingItem[]): string {
  if (!items.length) return ''
  const dec = items.filter((x) => x.kind === 'decision').length
  return `你還有 ${items.length} 件沒回${dec ? `（其中待確認 ${dec} 件）` : ''}。回「第 N 件照做／不用／駁回」就好。`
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
    if (!items.length) return { handled: true, reply: `${why}現在沒有要回的事了。` }
    return { handled: true, reply: `${why}重新列一次：\n${items.map((x) => `第 ${x.n} 件：${x.title}`).join('\n')}\n要處理哪一件請再說一次（例：「第 1 件照做」）。` }
  }

  async function build(username: string): Promise<PendingItem[]> {
    const out: Omit<PendingItem, 'n'>[] = []
    if (o.rooms) for (const d of await o.rooms.openDrafts(username)) out.push({ kind: 'draft', ref: d.meeting.id, title: `討論會議「${d.meeting.topic}」的結論草案還沒確認`, text: d.text.slice(0, 600) })
    const since = new Date(now().getTime() - ASK_DAYS * 86_400_000).toISOString()
    for (const c of await store.pmHistory(username, { limit: 30, target })) {
      const meta = c.meta ?? {}
      if (c.created_at < since || !meta.ask_owner || meta.ask_answered_at) continue
      out.push({ kind: 'ask', ref: String(c.id), title: `PM 問你：${String(meta.ask_owner).slice(0, 120)}`, text: String(c.reply ?? '').slice(0, 400) })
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
      return reshow(p.username, shown ? '清單是一陣子以前列的，可能變了，先不動手。' : '')
    }
    const picked = shown.items.find((x) => x.n === ref.n)
    if (!picked) return shown.items.length ? { handled: true, reply: `清單上沒有第 ${ref.n} 件，上次列的是 ${shown.items.length} 件。` } : (fresh.length ? reshow(p.username, '') : null)
    // 照上次列給他看的那一件（kind＋ref）找；已經不在了（處理過、過期）就不動手
    const it = fresh.find((x) => x.kind === picked.kind && x.ref === picked.ref)
    if (!it) return reshow(p.username, `第 ${ref.n} 件「${picked.title}」已經處理過或不在了，先不動手。`)
    const intent = parseDecisionIntent(ref.rest)
    if (it.kind === 'draft') {
      if (!o.rooms) return { handled: true, reply: '這個專案沒有接會議室。' }
      if (intent.kind === 'approve') {
        const r = await o.rooms.confirmDraft(it.ref, p.username)
        return { handled: true, reply: r.ok ? `好，照草案派出去了：\n${(r.results ?? []).map((x) => `・${x.title}（${x.result}）`).join('\n') || '沒有待辦'}` : r.message }
      }
      if (intent.kind === 'reject' || intent.kind === 'skip') {
        await o.rooms.dropDraft(it.ref, p.username)
        return { handled: true, reply: `好，${it.title.replace(/的結論草案還沒確認$/, '')}的草案放棄，待辦不派。` }
      }
      if (intent.kind === 'continue') return { handled: false, text: `繼續討論剛剛那件（會議 ${it.ref}）` }
      return { handled: false, text: `對討論會議的結論草案（會議 ${it.ref}）的修改：${ref.rest}\n改完帶改過的待辦確認派出去。\n草案：\n${it.text}` }
    }
    if (it.kind === 'ask') {
      const c = await store.getPmCommand(Number(it.ref))
      if (c) await store.updatePmCommand(c.id, { meta: toJson({ ...(c.meta ?? {}), ask_answered_at: now().toISOString() }) as never })
      return { handled: false, text: `（回覆你之前問的：${it.title.replace(/^PM 問你：/, '')}）${ref.rest}` }
    }
    if (!isDecider(core.project.deciders, p.username)) return { handled: true, reply: '待確認只有決定人可以同意或駁回。' }
    const action = intent.kind === 'approve' ? 'approve' : intent.kind === 'reject' ? 'reject' : intent.kind === 'revise' ? 'revise' : null
    if (!action) return { handled: true, reply: `「${it.title}」要同意、駁回，還是改完再議？` }
    const open = await store.getOpenMeeting()
    if (open && (open.agenda as { decision_id: string; status: string }[]).some((a) => a.decision_id === it.ref && !['approved', 'rejected', 'revise', 'skipped', 'outside'].includes(a.status))) {
      return { handled: true, reply: '這件正在待確認會議裡討論，請到會議裡說。' }
    }
    const r = await decide(core, it.ref, action, action === 'approve' ? '' : 'reason' in intent ? intent.reason : '', p.username)
    const zh = action === 'approve' ? '同意' : action === 'reject' ? '駁回' : '改完再議'
    return { handled: true, reply: `${r.ok ? '好，' : '沒成功：'}「${it.title}」${zh}${r.ok ? '了' : ''}。${r.message}` }
  }

  return { list, resolve, headline: async (username: string) => pendingHeadline(await list(username)) }
}

export type PmPending = ReturnType<typeof createPmPending>
