/**
 * /api/chat/<平台> 範本（Next.js App Router）：在聊天軟體回覆就能決定待確認。
 * 複製成 app/api/chat/[channel]/route.ts。三個平台共用一支，網址最後一段是 telegram／line／slack。
 *
 * 設定（放專案的密鑰檔，不進 repo）：
 *   Telegram：TELEGRAM_BOT_TOKEN、TELEGRAM_WEBHOOK_SECRET（setWebhook 時帶 secret_token=這個值）
 *   LINE：LINE_CHANNEL_SECRET、LINE_CHANNEL_TOKEN
 *   Slack：SLACK_SIGNING_SECRET、SLACK_BOT_TOKEN（chat:write、訂閱 message.im 事件）
 * 決定人第一次用：後台呼叫 chat.createBindCode('<決定人帳號>') 產一組 6 碼，在聊天軟體打「/bind 123456」。
 * 待確認要推到聊天軟體：createNotifier 的 skipKinds 改成 []（預設不推待確認）。
 */
import { NextRequest, NextResponse } from 'next/server'
import { createAgentCore, createChatApprovals, handleLineWebhook, handleSlackEvent, handleTelegramUpdate, PgStore } from '@baconaiplayer/ai-team-kit'
import project from '@/aiteam.config'
import { roles } from '@/agents'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let chat: ReturnType<typeof createChatApprovals> | null = null
function getChat() {
  if (chat) return chat
  const store = new PgStore({ connectionString: process.env.AITEAM_DATABASE_URL!, schema: project.schema })
  const core = createAgentCore({ project, store })
  for (const r of roles) core.defineRole(r)
  // 同意後要執行的動作，跟其他 route 一樣在這裡 registerAction（或 import 專案共用的登記函式）
  chat = createChatApprovals({ core })
  return chat
}

const post = (url: string, token: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })

export async function POST(req: NextRequest, ctx: { params: Promise<{ channel: string }> }) {
  const { channel } = await ctx.params
  const raw = await req.text()
  if (channel === 'telegram') {
    const r = await handleTelegramUpdate({ headers: req.headers, body: JSON.parse(raw || '{}') }, { chat: getChat(), secretToken: process.env.TELEGRAM_WEBHOOK_SECRET })
    if (r.reply) await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: r.reply.chatId, text: r.reply.text }) })
    return NextResponse.json({}, { status: r.status })
  }
  if (channel === 'line') {
    const r = await handleLineWebhook({ headers: req.headers, raw }, { chat: getChat(), channelSecret: process.env.LINE_CHANNEL_SECRET })
    for (const x of r.replies) await post('https://api.line.me/v2/bot/message/reply', process.env.LINE_CHANNEL_TOKEN!, { replyToken: x.replyToken, messages: [{ type: 'text', text: x.text }] })
    return NextResponse.json({}, { status: r.status })
  }
  if (channel === 'slack') {
    const r = await handleSlackEvent({ headers: req.headers, raw }, { chat: getChat(), signingSecret: process.env.SLACK_SIGNING_SECRET })
    if (r.reply) await post('https://slack.com/api/chat.postMessage', process.env.SLACK_BOT_TOKEN!, { channel: r.reply.chatId, text: r.reply.text, thread_ts: r.reply.threadTs })
    return NextResponse.json(r.body ?? {}, { status: r.status })
  }
  return NextResponse.json({ error: 'unknown channel' }, { status: 404 })
}
