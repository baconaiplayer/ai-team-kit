/**
 * 通知接頭：核心不 import 任何聊天或寄信套件，專案把 createNotifier() 的結果當 defineProject({ notify }) 或 ctx.notify 傳進去。
 *
 *   notify: createNotifier({ store, senders: [lineSender({ token, to, fetch })], flagKey: 'notify_agent' })
 *
 * 規則：
 *   - 待確認（kind approval）預設不推（決定人在「待確認」清單看、按同意／駁回），skipKinds 可改
 *   - L2「已做」告知每位員工各有開關 agent_notify_<id>（查不到＝關；agents:sync 會補列、預設開）
 *   - flagKey 有給＝整個通知出口的總開關（查不到＝關）
 *   - 非正式環境在訊息後面加一句標示（envLabel）
 *   - 送不出去不丟例外（回報結果給 onResult，原本的事照做）
 * 接頭（fetch 由專案注入，核心不帶任何套件）：lineSender（LINE）、telegramSender（Telegram）、slackSender（Slack）、
 *   webhookSender（任何網址：Discord、Teams、自己的服務）、emailSender（寄信函式注入）、noneSender（什麼都不做）。可以同時接好幾個。
 */
import type { NotifyKind, NotifyMeta, Notify } from '../agentCore/types'
import { agentNotifyFlagKey, featureFlagOn } from '../flags'
import type { Store } from '../store/types'

export interface SendResult {
  ok: boolean
  error?: string
}

export interface NotifySender {
  name: string
  send(text: string, meta?: NotifyMeta): Promise<SendResult>
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

/** LINE Messaging API push（一則文字訊息，超過 5000 字截斷）。token、對象由專案的密鑰檔給，不進 repo */
export function lineSender(o: { token: string; to: string; fetch: FetchLike; endpoint?: string }): NotifySender {
  return {
    name: 'line',
    async send(text) {
      try {
        const r = await o.fetch(o.endpoint ?? 'https://api.line.me/v2/bot/message/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.token}` },
          body: JSON.stringify({ to: o.to, messages: [{ type: 'text', text: text.slice(0, 5000) }] }),
        })
        if (r.ok) return { ok: true }
        return { ok: false, error: `LINE ${r.status}：${(await r.text()).slice(0, 200)}` }
      } catch (e) {
        return { ok: false, error: (e as Error).message }
      }
    },
  }
}

/** 寄信（寄信函式由專案注入：Gmail API、SMTP、任何服務都行） */
export function emailSender(o: { send: (p: { subject: string; text: string }) => Promise<void>; subject?: (text: string, meta?: NotifyMeta) => string }): NotifySender {
  return {
    name: 'email',
    async send(text, meta) {
      try {
        await o.send({ subject: o.subject?.(text, meta) ?? text.split('\n')[0].slice(0, 80), text })
        return { ok: true }
      } catch (e) {
        return { ok: false, error: (e as Error).message }
      }
    },
  }
}

/** 共用：POST JSON，回 SendResult（不丟例外） */
async function postJson(fetch: FetchLike, label: string, url: string, body: unknown, headers: Record<string, string> = {}): Promise<SendResult> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
    if (r.ok) return { ok: true }
    return { ok: false, error: `${label} ${r.status}：${(await r.text()).slice(0, 200)}` }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** Telegram Bot API sendMessage（一則文字，超過 4096 字截斷）。botToken、chatId（個人或群組）由專案的密鑰檔給，不進 repo */
export function telegramSender(o: { botToken: string; chatId: string | number; fetch: FetchLike; apiBase?: string }): NotifySender {
  return {
    name: 'telegram',
    send: (text) => postJson(o.fetch, 'Telegram', `${o.apiBase ?? 'https://api.telegram.org'}/bot${o.botToken}/sendMessage`, { chat_id: o.chatId, text: text.slice(0, 4096), disable_web_page_preview: true }),
  }
}

/** Slack Incoming Webhook（webhook 網址本身就是密碼，放密鑰檔，不進 repo；一則最多 40000 字） */
export function slackSender(o: { webhookUrl: string; fetch: FetchLike }): NotifySender {
  return { name: 'slack', send: (text) => postJson(o.fetch, 'Slack', o.webhookUrl, { text: text.slice(0, 40000) }) }
}

/** 通用 Webhook：POST { text, kind, agent_id } 到任何網址（Discord、Teams、自己的服務都能接）；body 可自訂 */
export function webhookSender(o: { url: string; fetch: FetchLike; headers?: Record<string, string>; body?: (text: string, meta?: NotifyMeta) => unknown; name?: string }): NotifySender {
  return {
    name: o.name ?? 'webhook',
    send: (text, meta) => postJson(o.fetch, o.name ?? 'Webhook', o.url, o.body ? o.body(text, meta) : { text, kind: meta?.kind ?? null, agent_id: meta?.agentId ?? null }, o.headers),
  }
}

export const noneSender: NotifySender = { name: 'none', send: async () => ({ ok: true }) }

export interface NotifierOptions {
  store: Pick<Store, 'getFlag'>
  senders: NotifySender[]
  /** 整個出口的總開關（查不到＝關）；沒給＝不看 */
  flagKey?: string
  /** 這幾種不推，預設 ['approval'] */
  skipKinds?: NotifyKind[]
  /** 「已做」告知照每位員工的開關（預設 true） */
  perAgentDone?: boolean
  /** 非正式環境的標示（例：「（測試站，這則不用回）」），有給就接在訊息後面 */
  envLabel?: string
  onResult?: (r: { text: string; meta?: NotifyMeta; results: { sender: string; ok: boolean; error?: string }[]; skipped?: string }) => void
}

export function createNotifier(o: NotifierOptions): Notify {
  const skip = new Set<NotifyKind>(o.skipKinds ?? ['approval'])
  return async (text, meta) => {
    const report = (skipped: string) => o.onResult?.({ text, meta, results: [], skipped })
    if (meta?.kind && skip.has(meta.kind)) return report(`kind ${meta.kind}`)
    if (o.flagKey && !(await featureFlagOn(o.store, o.flagKey))) return report(`flag ${o.flagKey}`)
    if (meta?.kind === 'done' && o.perAgentDone !== false && !(await featureFlagOn(o.store, agentNotifyFlagKey(meta.agentId)))) return report(`flag ${agentNotifyFlagKey(meta.agentId)}`)
    const body = o.envLabel ? `${text}\n${o.envLabel}` : text
    const results: { sender: string; ok: boolean; error?: string }[] = []
    for (const s of o.senders) {
      const r = await s.send(body, meta).catch((e: Error) => ({ ok: false, error: e.message }))
      results.push({ sender: s.name, ...r })
    }
    o.onResult?.({ text: body, meta, results })
  }
}
