/**
 * 在聊天軟體回覆就能決定待確認：綁定、對到哪一件、照決定人規則執行、各平台驗簽章。
 */
import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createChatApprovals, handleLineWebhook, handleSlackEvent, handleTelegramUpdate, parseChatReply } from '../packages/core'
import { forEachStore } from './helpers/harness'
import { setup } from './helpers/setup'

describe('parseChatReply', () => {
  it('同意／駁回／退回＋編號或回覆那則；綁定、詳情、說明', () => {
    expect(parseChatReply('同意', '【待確認 AB12CD】營運專員 想做：付款')).toMatchObject({ kind: 'decide', action: 'approve', code: 'AB12CD' })
    expect(parseChatReply('同意 ab12cd')).toMatchObject({ kind: 'decide', action: 'approve', code: 'AB12CD' })
    expect(parseChatReply('駁回 AB12CD 太貴了')).toMatchObject({ kind: 'decide', action: 'reject', code: 'AB12CD', note: '太貴了' })
    expect(parseChatReply('駁回，先換貨', '【待確認 AB12CD】x')).toMatchObject({ kind: 'decide', action: 'reject', code: 'AB12CD' })
    expect(parseChatReply('退回 先換貨', '【待確認 AB12CD】x')).toMatchObject({ kind: 'decide', action: 'revise', note: '先換貨' })
    expect(parseChatReply('approve')).toMatchObject({ kind: 'decide', code: null })
    expect(parseChatReply('/bind 123456')).toEqual({ kind: 'bind', bindCode: '123456' })
    expect(parseChatReply('詳情', '【待確認 AB12CD】x')).toMatchObject({ kind: 'detail', code: 'AB12CD' })
    expect(parseChatReply('今天天氣不錯')).toEqual({ kind: 'unknown' })
    expect(parseChatReply('好的謝謝', '【待確認 AB12CD】x')).toEqual({ kind: 'unknown' })
    expect(parseChatReply('不同意 AB12CD')).toMatchObject({ kind: 'decide', action: 'reject', code: 'AB12CD' })
    expect(parseChatReply('同意，AB12CD')).toMatchObject({ kind: 'decide', action: 'approve', code: 'AB12CD' })
  })
})

forEachStore((make) => {
  describe('createChatApprovals', () => {
    async function rig() {
      const run = vi.fn(async () => ({ ok: true }))
      const s = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make() })
      s.core.registerAction('pay', { run })
      const chat = createChatApprovals({ core: s.core, bindings: { owner_a: { telegram: '111' } } })
      const ask = async () => {
        const r = await s.core.act('ops', 'pay', { amount: 800 }, { summary: '買廣告 800 元' })
        if (r.status !== 'awaiting_approval') throw new Error('要送待確認')
        return r
      }
      return { ...s, run, chat, ask }
    }
    const msg = (userId: string, text: string, replyToText?: string) => ({ channel: 'telegram', userId, chatId: userId, text, replyToText })

    it('綁定過的決定人回覆「同意」→ 真的執行；陌生人說同意不算', async () => {
      const r = await rig()
      const a = await r.ask()
      const notice = r.notes.at(-1)!.text
      expect(notice).toMatch(/回覆這則「同意」/)
      expect(await r.chat.handle(msg('999', '同意', notice))).toMatch(/還沒綁定/)
      expect(r.run).not.toHaveBeenCalled()
      expect(await r.chat.handle(msg('111', '同意', notice))).toMatch(/【同意 .+】已執行/)
      expect(r.run).toHaveBeenCalledTimes(1)
      expect((await r.store.getApproval(a.approvalId))?.decided_by).toBe('owner_a')
      expect(await r.chat.handle(msg('111', `同意 ${a.shortCode}`))).toMatch(/已經處理過了/)
      expect(r.run).toHaveBeenCalledTimes(1)
    })

    it('沒說是哪一件不做；駁回帶原因；詳情列出實際會執行的內容', async () => {
      const r = await rig()
      const a = await r.ask()
      expect(await r.chat.handle(msg('111', '同意'))).toMatch(/是哪一件/)
      expect(await r.chat.handle(msg('111', `詳情 ${a.shortCode}`))).toMatch(/實際會執行：pay \{"amount":800\}/)
      expect(await r.chat.handle(msg('111', `駁回 ${a.shortCode} 先換貨`))).toMatch(/已駁回/)
      expect((await r.store.getApproval(a.approvalId))).toMatchObject({ status: 'rejected', decision_note: '先換貨' })
      expect(r.run).not.toHaveBeenCalled()
    })

    it('一次性綁定碼：10 分鐘有效、用一次就失效；錯 5 次鎖 1 小時；不是決定人產不了', async () => {
      const r = await rig()
      expect(await r.chat.createBindCode('random')).toMatchObject({ ok: false })
      const c = await r.chat.createBindCode('owner_b')
      if (!c.ok) throw new Error('x')
      expect(await r.chat.handle({ channel: 'line', userId: 'Uabc', chatId: 'Uabc', text: `/bind ${c.code}` })).toMatch(/綁定好了.*owner_b/)
      expect(await r.chat.deciderOf('line', 'Uabc')).toBe('owner_b')
      expect(await r.chat.handle({ channel: 'line', userId: 'Uother', chatId: 'Uother', text: `/bind ${c.code}` })).toMatch(/不對或過期/)
      for (let i = 0; i < 4; i++) await r.chat.handle({ channel: 'line', userId: 'Uother', chatId: 'Uother', text: '/bind 000000' })
      const good = await r.chat.createBindCode('owner_a')
      if (!good.ok) throw new Error('x')
      expect(await r.chat.handle({ channel: 'line', userId: 'Uother', chatId: 'Uother', text: `/bind ${good.code}` })).toMatch(/錯太多次/)
    })
  })
})

describe('各平台入口：驗簽章', () => {
  const chat = { handle: vi.fn(async () => '好的'), createBindCode: vi.fn(), deciderOf: vi.fn(), help: '' } as never

  it('Telegram：secret token 不對 401；機器人自己的訊息不處理', async () => {
    const body = { message: { text: '同意', from: { id: 1 }, chat: { id: 1 }, reply_to_message: { text: '【待確認 AB12CD】' } } }
    expect((await handleTelegramUpdate({ headers: {}, body }, { chat, secretToken: 's' })).status).toBe(401)
    expect(await handleTelegramUpdate({ headers: { 'x-telegram-bot-api-secret-token': 's' }, body }, { chat, secretToken: 's' })).toEqual({ status: 200, reply: { chatId: '1', text: '好的' } })
    expect((await handleTelegramUpdate({ headers: { 'x-telegram-bot-api-secret-token': 's' }, body: { message: { ...body.message, from: { id: 2, is_bot: true } } } }, { chat, secretToken: 's' })).reply).toBeUndefined()
  })

  it('LINE：簽章不對 401；對了回 replyToken', async () => {
    const raw = JSON.stringify({ events: [{ type: 'message', replyToken: 'rt', source: { userId: 'U1' }, message: { type: 'text', text: '同意 AB12CD' } }] })
    expect((await handleLineWebhook({ headers: { 'x-line-signature': 'bad' }, raw }, { chat, channelSecret: 'cs' })).status).toBe(401)
    const sig = createHmac('sha256', 'cs').update(raw).digest('base64')
    expect(await handleLineWebhook({ headers: { 'x-line-signature': sig }, raw }, { chat, channelSecret: 'cs' })).toEqual({ status: 200, replies: [{ replyToken: 'rt', text: '好的' }] })
  })

  it('Slack：簽章、時間差 5 分鐘、url_verification', async () => {
    const now = () => new Date('2026-11-27T00:00:00Z')
    const ts = String(Math.floor(now().getTime() / 1000))
    const sign = (raw: string, t = ts) => `v0=${createHmac('sha256', 'ss').update(`v0:${t}:${raw}`).digest('hex')}`
    const ver = JSON.stringify({ type: 'url_verification', challenge: 'c1' })
    expect(await handleSlackEvent({ headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': sign(ver) }, raw: ver }, { chat, signingSecret: 'ss', now })).toEqual({ status: 200, body: { challenge: 'c1' } })
    const old = String(Number(ts) - 600)
    expect((await handleSlackEvent({ headers: { 'x-slack-request-timestamp': old, 'x-slack-signature': sign(ver, old) }, raw: ver }, { chat, signingSecret: 'ss', now })).status).toBe(401)
    const ev = JSON.stringify({ type: 'event_callback', event: { type: 'message', user: 'U9', text: '同意 AB12CD', channel: 'C1' } })
    expect((await handleSlackEvent({ headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': sign(ev) }, raw: ev }, { chat, signingSecret: 'ss', now })).reply).toMatchObject({ chatId: 'C1', text: '好的' })
    expect((await handleSlackEvent({ headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': 'v0=bad' }, raw: ev }, { chat, signingSecret: 'ss', now })).status).toBe(401)
  })
})
