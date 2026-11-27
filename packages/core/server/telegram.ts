/**
 * Telegram「主動去拿訊息」（getUpdates 長輪詢）：不需要對外網址、不需要 Tunnel，家裡電腦就能收到老闆的回覆。
 * 跟 webhook 二選一（Telegram 規定）：用這個之前會先 deleteWebhook。
 *
 *   const tg = telegramPoller({ token, fetch, onMessage: async (m) => '回覆的字' })
 *   tg.start()；tg.stop()
 */

export interface TelegramMessage {
  updateId: number
  chatId: string
  userId: string
  text: string
  replyToText: string | null
  isBot: boolean
}

type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export function telegramApi(token: string, f: FetchFn = fetch as unknown as FetchFn, base = 'https://api.telegram.org') {
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('Telegram bot token 格式不對（長得像 123456:ABC-…）')
  const call = async <T = unknown>(method: string, body: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> => {
    const r = await f(`${base}/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
    const j = (await r.json()) as { ok?: boolean; result?: T; description?: string }
    if (!j.ok) throw new Error(`Telegram ${method}：${j.description ?? r.status}`)
    return j.result as T
  }
  return {
    getMe: () => call<{ id: number; username: string; first_name: string }>('getMe'),
    deleteWebhook: () => call('deleteWebhook', { drop_pending_updates: false }),
    sendMessage: (chatId: string, text: string) => call('sendMessage', { chat_id: chatId, text: text.slice(0, 4096), disable_web_page_preview: true }),
    getUpdates: async (offset: number, timeoutSec: number): Promise<TelegramMessage[]> => {
      const rs = await call<{ update_id: number; message?: { text?: string; chat?: { id: number | string }; from?: { id: number | string; is_bot?: boolean }; reply_to_message?: { text?: string } } }[]>('getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message'] }, (timeoutSec + 10) * 1000)
      return rs.map((u) => ({
        updateId: u.update_id,
        chatId: String(u.message?.chat?.id ?? ''),
        userId: String(u.message?.from?.id ?? ''),
        text: u.message?.text ?? '',
        replyToText: u.message?.reply_to_message?.text ?? null,
        isBot: !!u.message?.from?.is_bot,
      }))
    },
  }
}
export type TelegramApi = ReturnType<typeof telegramApi>

export function telegramPoller(o: { api: TelegramApi; onMessage: (m: TelegramMessage) => Promise<string | null>; onError?: (e: Error) => void; timeoutSec?: number; offset?: number; onOffset?: (n: number) => void; idleMs?: number }) {
  let running = false
  let offset = o.offset ?? 0
  async function once(): Promise<number> {
    const ms = await o.api.getUpdates(offset, o.timeoutSec ?? 25)
    for (const m of ms) {
      offset = Math.max(offset, m.updateId + 1)
      o.onOffset?.(offset)
      if (!m.text || m.isBot || !m.chatId) continue
      try {
        const reply = await o.onMessage(m)
        if (reply) await o.api.sendMessage(m.chatId, reply)
      } catch (e) {
        o.onError?.(e as Error)
      }
    }
    return ms.length
  }
  async function loop() {
    try { await o.api.deleteWebhook() } catch (e) { o.onError?.(e as Error) }
    while (running) {
      try {
        const t0 = Date.now()
        const n = await once()
        // 沒有訊息又回得很快（網路怪、或不是長輪詢）：等一下再問，免得空轉
        if (!n && Date.now() - t0 < 1000) await new Promise((r) => setTimeout(r, o.idleMs ?? 1000))
      } catch (e) {
        o.onError?.(e as Error)
        await new Promise((r) => setTimeout(r, 5000))
      }
    }
  }
  return {
    start() { if (!running) { running = true; void loop() } },
    stop() { running = false },
    once,
    get offset() { return offset },
  }
}

/**
 * `ai-team-kit telegram setup --token <token>`：檢查 token（getMe）→ 寫進設定檔（取代註解掉的那行或加在最後）。
 * 回機器人名字，讓人知道要去 Telegram 找誰。token 只寫進設定檔（權限 600），不印出來。
 */
export async function setupTelegram(o: { token: string; envFile: string; fetch?: FetchFn }): Promise<{ bot: string }> {
  const { readFileSync, writeFileSync, existsSync, chmodSync, mkdirSync } = await import('node:fs')
  const { dirname } = await import('node:path')
  const api = telegramApi(o.token.trim(), o.fetch)
  const me = await api.getMe()
  const before = existsSync(o.envFile) ? readFileSync(o.envFile, 'utf8') : ''
  const line = `TELEGRAM_BOT_TOKEN=${o.token.trim()}`
  const after = /^#?\s*TELEGRAM_BOT_TOKEN=.*$/m.test(before) ? before.replace(/^#?\s*TELEGRAM_BOT_TOKEN=.*$/m, line) : `${before}${before && !before.endsWith('\n') ? '\n' : ''}${line}\n`
  mkdirSync(dirname(o.envFile), { recursive: true })
  writeFileSync(o.envFile, after)
  if (process.platform !== 'win32') chmodSync(o.envFile, 0o600)
  return { bot: me.username }
}
