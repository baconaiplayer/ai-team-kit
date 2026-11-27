/**
 * 在聊天軟體裡回覆就能決定待確認（Telegram、LINE、Slack；其他平台照 ChatMessage 接）。
 *
 *   決定人收到「【待確認 ABC123】…」→ 直接回覆那則「同意」／「駁回 原因」／「退回 要改哪裡」，
 *   或打「同意 ABC123」→ 核心照決定人規則執行（owner.decide，跟後台按鈕同一條路）→ 回一句結果。
 *
 * 安全：
 *   - 平台的簽章／密碼先驗（handleTelegramUpdate／handleLineWebhook／handleSlackEvent），驗不過整包丟掉
 *   - 只有「綁定過的決定人」講話才算：聊天帳號 ↔ 決定人帳號（專案設定 chatBindings，或用一次性綁定碼 /bind 123456）
 *   - 一定要對到哪一件：回覆那則待確認、或寫出編號；只寫「同意」又沒回覆任何一則＝不知道是哪件，不做
 *   - 綁定碼 10 分鐘有效、用一次就失效；同一個聊天帳號錯 5 次鎖 1 小時
 * 純邏輯＋注入的 Store；不帶任何聊天套件，回覆用專案注入的 reply。
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import type { AgentCore } from '../agentCore/core'
import { decide, fromApprovalRow, isDecider, type DecideAction } from '../owner'
import { secretMatches } from '../secret'
import { tr } from '../i18n'
import { M } from './messages'

export type ChatChannel = 'telegram' | 'line' | 'slack' | (string & {})

export interface ChatMessage {
  channel: ChatChannel
  /** 平台上的使用者 id（Telegram from.id、LINE userId、Slack user） */
  userId: string
  /** 要回到哪個對話（Telegram chat.id、LINE userId／groupId、Slack channel） */
  chatId: string
  text: string
  /** 回覆的是哪一則（平台有給才有） */
  replyToText?: string | null
}

/** 專案設定的固定綁定：{ 決定人帳號: { telegram: '12345', line: 'Uxxxx', slack: 'U0123' } } */
export type ChatBindings = Record<string, Partial<Record<ChatChannel, string>>>

const SYS = 'system'
const bindKey = (ch: string, uid: string) => `chat_bind:${ch}:${uid}`
const codeKey = (code: string) => `chat_bindcode:${code}`
const failKey = (ch: string, uid: string) => `chat_fail:${ch}:${uid}`
const CODE_TTL_MS = 10 * 60_000
const MAX_FAILS = 5
const LOCK_MS = 3600_000

// 開頭是決定詞、後面接空白／標點或結束（「好的謝謝」不算同意；「駁回，先換貨」算駁回）
const LEAD = (words: string) => new RegExp(`^(${words})(?=$|[\\s，,。.！!：:])[\\s，,。.！!：:]*(.*)$`, 'i')
// 不管專案語言，中英文都認得
const APPROVE = LEAD('同意|核准|可以|ok|okay|yes|y|approve|approved|sure|go ahead|lgtm')
const REJECT = LEAD('駁回|不同意|不要|不行|no|n|nope|reject|rejected|deny|decline')
const REVISE = LEAD('退回修改|退回|修改|revise|send back|needs changes|rework')

export interface ParsedReply {
  kind: 'decide' | 'bind' | 'detail' | 'help' | 'unknown'
  action?: DecideAction
  code?: string | null
  note?: string
  bindCode?: string
}

/** 抓待確認編號：「【待確認 ABC123】」或文字裡單獨的 6 碼英數 */
export function codeIn(text: string | null | undefined): string | null {
  if (!text) return null
  const m =
    text.match(/【待確認\s*([A-Z0-9]{6})】/i) ??
    text.match(/\[Approval\s*([A-Z0-9]{6})\]/i) ??
    text.match(/(?:^|[\s#：:])([A-F0-9]{6})(?=$|[\s，,。.！!])/i)
  return m ? m[1].toUpperCase() : null
}

/** 解析決定人的回覆。「同意」「同意 ABC123」「駁回 ABC123 太貴了」「退回 先換貨」「/bind 123456」「詳情 ABC123」 */
export function parseChatReply(text: string, replyToText?: string | null): ParsedReply {
  const t = text.trim().replace(/\s+/g, ' ')
  const bind = t.match(/^\/?(?:bind|綁定)\s+(\d{6})$/i)
  if (bind) return { kind: 'bind', bindCode: bind[1] }
  if (/^\/?(help|start|說明|怎麼用|how)$/i.test(t)) return { kind: 'help' }
  const det = t.match(/^\/?(詳情|detail|details|info)(?=$|[\s，,：:])(.*)$/i)
  if (det) return { kind: 'detail', code: codeIn(det[2]) ?? codeIn(replyToText) }
  const rj = t.match(REJECT)
  const rv = rj ? null : t.match(REVISE)
  const ap = rj || rv ? null : t.match(APPROVE)
  const action: DecideAction | null = rj ? 'reject' : rv ? 'revise' : ap ? 'approve' : null
  if (!action) return { kind: 'unknown' }
  let restText = ((rj ?? rv ?? ap)![2] ?? '').trim()
  let code = codeIn(restText)
  if (code) restText = restText.replace(new RegExp(`【待確認\\s*${code}】|\\[Approval\\s*${code}\\]|#?${code}`, 'i'), '').trim()
  code = code ?? codeIn(replyToText)
  return { kind: 'decide', action, code, note: restText.replace(/^[，,：:\s]+/, '').trim() }
}

export interface ChatDeps {
  core: AgentCore
  /** 專案設定的固定綁定（可以不給，只用綁定碼） */
  bindings?: ChatBindings
  now?: () => Date
}

export function createChatApprovals(d: ChatDeps) {
  const { core } = d
  const t = tr(M, core.project.locale)
  const store = core.store
  const now = d.now ?? core.now

  async function deciderOf(channel: string, userId: string): Promise<string | null> {
    for (const [username, chans] of Object.entries(d.bindings ?? {})) {
      if (chans[channel] && String(chans[channel]) === userId && isDecider(core.project.deciders, username)) return username
    }
    const row = await store.getSetting(SYS, bindKey(channel, userId))
    const u = (row?.value as { username?: string } | null)?.username
    return u && isDecider(core.project.deciders, u) ? u : null
  }

  /** 後台給決定人產一次性綁定碼（10 分鐘內在聊天軟體打「/bind 123456」） */
  async function createBindCode(username: string): Promise<{ ok: true; code: string; expiresAt: string } | { ok: false; message: string }> {
    if (!isDecider(core.project.deciders, username)) return { ok: false, message: t('notDecider', { user: username }) }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    const expiresAt = new Date(now().getTime() + CODE_TTL_MS).toISOString()
    await store.setSetting(SYS, codeKey(code), { username, expires_at: expiresAt }, username)
    return { ok: true, code, expiresAt }
  }

  async function locked(channel: string, userId: string): Promise<boolean> {
    const v = (await store.getSetting(SYS, failKey(channel, userId)))?.value as { n?: number; until?: string | null } | null
    return !!v?.until && Date.parse(v.until) > now().getTime()
  }
  async function addFail(channel: string, userId: string) {
    const v = ((await store.getSetting(SYS, failKey(channel, userId)))?.value as { n?: number } | null) ?? {}
    const n = Number(v.n ?? 0) + 1
    await store.setSetting(SYS, failKey(channel, userId), n >= MAX_FAILS ? { n: 0, until: new Date(now().getTime() + LOCK_MS).toISOString() } : { n, until: null }, SYS)
  }

  const HELP = t('help')

  /** 處理一則訊息，回要回覆的字（null＝不回，例如沒綁定的陌生人講閒話） */
  async function handle(m: ChatMessage): Promise<string | null> {
    const p = parseChatReply(m.text, m.replyToText)
    if (await locked(m.channel, m.userId)) return p.kind === 'unknown' ? null : t('locked')

    if (p.kind === 'bind') {
      const row = await store.getSetting(SYS, codeKey(p.bindCode!))
      const v = row?.value as { username?: string; expires_at?: string; used_at?: string } | null
      if (!v?.username || v.used_at || !v.expires_at || Date.parse(v.expires_at) < now().getTime() || !isDecider(core.project.deciders, v.username)) {
        await addFail(m.channel, m.userId)
        return t('badBindCode')
      }
      await store.setSetting(SYS, codeKey(p.bindCode!), { ...v, used_at: now().toISOString(), used_by: `${m.channel}:${m.userId}` }, v.username)
      await store.setSetting(SYS, bindKey(m.channel, m.userId), { username: v.username, bound_at: now().toISOString() }, v.username)
      return t('bound', { user: v.username })
    }

    const by = await deciderOf(m.channel, m.userId)
    if (!by) {
      if (p.kind === 'unknown') return null
      await addFail(m.channel, m.userId)
      return t('notBound')
    }
    if (p.kind === 'help' || p.kind === 'unknown') return p.kind === 'help' ? HELP : null

    if (!p.code) return t('whichOne')
    const ap = await core.findPendingApproval(p.code)
    if (!ap) {
      const any = await core.findApprovalByCode(p.code)
      return any ? t('handled', { code: p.code, status: any.status }) : t('notFound', { code: p.code })
    }

    if (p.kind === 'detail') {
      const dec = fromApprovalRow(core, ap)
      const input = (ap.input ?? {}) as Record<string, unknown>
      const { decision: _d, ...rest } = input
      const follow = input.followup as { action?: string; input?: unknown } | undefined
      const what = follow?.action ? `${follow.action} ${JSON.stringify(follow.input ?? {})}` : `${ap.action} ${JSON.stringify(rest)}`
      return [
        t('detailHead', { code: ap.short_code, title: dec?.title ?? ap.summary }),
        dec ? t('detailBody', dec) : '',
        ap.estimated_cost ? t('detailCost', { cost: String(ap.estimated_cost) }) : '',
        t('detailRun', { what: what.slice(0, 600) }),
        t('detailExpires', { at: String(ap.expires_at) }),
      ].filter(Boolean).join('\n')
    }

    const r = await decide(core, ap.id, p.action!, p.note ?? '', by)
    const label = t(p.action === 'approve' ? 'labelApprove' : p.action === 'reject' ? 'labelReject' : 'labelRevise')
    return t('result', { label, code: ap.short_code, msg: r.message })
  }

  return { handle, createBindCode, deciderOf, help: HELP }
}

export type ChatApprovals = ReturnType<typeof createChatApprovals>

// ─────────── 各平台的入口（驗簽章 → 轉成 ChatMessage） ───────────

type Headers = Record<string, string | string[] | undefined> | { get(n: string): string | null }
const header = (h: Headers, k: string): string | null => {
  if (typeof (h as { get?: unknown }).get === 'function') return (h as { get(n: string): string | null }).get(k)
  const v = (h as Record<string, string | string[] | undefined>)[k] ?? (h as Record<string, string | string[] | undefined>)[k.toLowerCase()]
  return Array.isArray(v) ? v[0] ?? null : v ?? null
}
const hmacEq = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Telegram Bot webhook（setWebhook 時帶 secret_token，Telegram 每次放在 X-Telegram-Bot-Api-Secret-Token）。
 * 回 { status, reply? }：reply 有值就用 Bot API sendMessage 回到 reply.chatId。
 */
export async function handleTelegramUpdate(req: { headers: Headers; body: unknown }, d: { chat: ChatApprovals; secretToken: string | undefined }) {
  if (!secretMatches(header(req.headers, 'x-telegram-bot-api-secret-token'), d.secretToken)) return { status: 401 as const }
  const u = (req.body ?? {}) as { message?: { text?: string; from?: { id?: number | string; is_bot?: boolean }; chat?: { id?: number | string }; reply_to_message?: { text?: string } } }
  const msg = u.message
  if (!msg?.text || !msg.from?.id || msg.from.is_bot || msg.chat?.id == null) return { status: 200 as const }
  const m: ChatMessage = { channel: 'telegram', userId: String(msg.from.id), chatId: String(msg.chat.id), text: msg.text, replyToText: msg.reply_to_message?.text ?? null }
  const text = await d.chat.handle(m)
  return { status: 200 as const, reply: text ? { chatId: m.chatId, text } : undefined }
}

/** LINE Messaging API webhook：x-line-signature＝base64(HMAC-SHA256(channelSecret, 原始 body))。raw 一定要是原始字串 */
export async function handleLineWebhook(req: { headers: Headers; raw: string }, d: { chat: ChatApprovals; channelSecret: string | undefined }) {
  const sig = header(req.headers, 'x-line-signature')
  if (!d.channelSecret || !sig || !hmacEq(createHmac('sha256', d.channelSecret).update(req.raw).digest('base64'), sig)) return { status: 401 as const, replies: [] }
  let body: { events?: { type?: string; replyToken?: string; source?: { userId?: string; groupId?: string; roomId?: string }; message?: { type?: string; text?: string } }[] }
  try { body = JSON.parse(req.raw) } catch { return { status: 400 as const, replies: [] } }
  const replies: { replyToken: string; text: string }[] = []
  for (const e of body.events ?? []) {
    if (e.type !== 'message' || e.message?.type !== 'text' || !e.source?.userId || !e.message.text) continue
    const text = await d.chat.handle({ channel: 'line', userId: e.source.userId, chatId: e.source.groupId ?? e.source.roomId ?? e.source.userId, text: e.message.text })
    if (text && e.replyToken) replies.push({ replyToken: e.replyToken, text })
  }
  return { status: 200 as const, replies }
}

/**
 * Slack Events API：X-Slack-Signature＝v0=HMAC-SHA256(signingSecret, `v0:${timestamp}:${原始 body}`)，時間差 5 分鐘內。
 * url_verification 回 challenge。回 { status, body?, reply? }。
 */
export async function handleSlackEvent(req: { headers: Headers; raw: string }, d: { chat: ChatApprovals; signingSecret: string | undefined; now?: () => Date }) {
  const ts = header(req.headers, 'x-slack-request-timestamp')
  const sig = header(req.headers, 'x-slack-signature')
  const nowS = Math.floor((d.now?.() ?? new Date()).getTime() / 1000)
  if (!d.signingSecret || !ts || !sig || Math.abs(nowS - Number(ts)) > 300) return { status: 401 as const }
  const want = `v0=${createHmac('sha256', d.signingSecret).update(`v0:${ts}:${req.raw}`).digest('hex')}`
  if (!hmacEq(want, sig)) return { status: 401 as const }
  let body: { type?: string; challenge?: string; event?: { type?: string; user?: string; bot_id?: string; text?: string; channel?: string; thread_ts?: string } }
  try { body = JSON.parse(req.raw) } catch { return { status: 400 as const } }
  if (body.type === 'url_verification') return { status: 200 as const, body: { challenge: body.challenge } }
  const e = body.event
  if (body.type !== 'event_callback' || e?.type !== 'message' || !e.user || e.bot_id || !e.text || !e.channel) return { status: 200 as const }
  const text = await d.chat.handle({ channel: 'slack', userId: e.user, chatId: e.channel, text: e.text })
  return { status: 200 as const, reply: text ? { chatId: e.channel, text, threadTs: e.thread_ts } : undefined }
}
