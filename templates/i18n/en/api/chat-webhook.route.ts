/**
 * /api/chat/<platform> template (Next.js App Router): decide approvals by replying in your chat app.
 * Copy to app/api/chat/[channel]/route.ts. One route serves all three platforms; the last URL segment is telegram / line / slack.
 *
 * Settings (in the project's secrets file, never in the repo):
 *   Telegram: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET (pass secret_token=<this value> when calling setWebhook)
 *   LINE: LINE_CHANNEL_SECRET, LINE_CHANNEL_TOKEN
 *   Slack: SLACK_SIGNING_SECRET, SLACK_BOT_TOKEN (chat:write, subscribe to the message.im event)
 * First use by a decider: call chat.createBindCode('<decider account>') from the backend to get a 6-digit code, then type "/bind 123456" in the chat app.
 * To push approvals to the chat app: set createNotifier's skipKinds to [] (approvals are not pushed by default).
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
  // Actions to run after approval: registerAction here like the other routes do (or import the project's shared registration function)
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
