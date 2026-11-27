/**
 * K3-3 老闆會議：議程＝所有待確認；對話框沒有按鈕、全部用講的；真人說話一定有人回；自然語言做決定（含否定詞）；
 * 結論後問「要同意、駁回，還是再討論？」；繼續討論不重出相似結論；兩位決定人都在要一致；30 分鐘沒人在自動散會；會外按鈕在會議中被擋。
 */
import { describe, expect, it, vi } from 'vitest'
import { createOwnerMeeting, meeting as M } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore, type Harness } from './helpers/harness'
import { setup } from './helpers/setup'

describe('會議純函式', () => {
  it('自然語言做決定、否定詞拿不準交 AI', () => {
    expect(M.parseDecisionIntent('這件同意').kind).toBe('approve')
    expect(M.parseDecisionIntent('駁回').kind).toBe('reject')
    expect(M.parseDecisionIntent('不同意').kind).toBe('reject')
    expect(M.parseDecisionIntent('就照你的建議做').kind).toBe('approve')
    expect(M.parseDecisionIntent('不要駁回').kind).toBe('unsure')
    expect(M.parseDecisionIntent('別同意').kind).toBe('unsure')
    expect(M.parseDecisionIntent('可以駁回嗎？').kind).toBe('unsure')
    expect(M.parseDecisionIntent('我同意財務長說的風險，但是金額要調整').kind).toBe('unsure')
    expect(M.parseDecisionIntent('再討論一下').kind).toBe('continue')
    expect(M.parseDecisionIntent('跳過').kind).toBe('skip')
    expect(M.parseDecisionIntent('散會').kind).toBe('end')
    expect(M.parseDecisionIntent('給我結論').kind).toBe('conclude')
    expect(M.parseDecisionIntent('改完再議：金額降到一半').kind).toBe('revise')
    expect(M.parseDecisionIntent('這個月的數字怎麼樣').kind).toBe('none')
    expect(M.intentFromJson('{"decide":"approve","reason":"不要駁回＝同意"}', 'x').kind).toBe('approve')
  })
  it('結論一定問那句、相似結論算重複', () => {
    const c = { recommend: 'approve' as const, reason: '花費小、效果明確', risk: '' }
    expect(M.conclusionText(c)).toContain(M.ASK_DECISION)
    expect(M.isRepeatConclusion(c, { ...c, reason: '花費小，效果明確' })).toBe(true)
    expect(M.isRepeatConclusion(c, { recommend: 'reject', reason: '花費小、效果明確', risk: '' })).toBe(false)
  })
})

async function room(h: Harness, n = 2, runner?: AiRunner) {
  let t = Date.now()
  const base = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: h, now: () => new Date(t) })
  const run = vi.fn(async (i: unknown) => ({ ran: i }))
  base.core.registerAction('pay', { ownerType: null, run })
  const ids: string[] = []
  for (let i = 0; i < n; i++) {
    const r = await base.core.act('ops', 'pay', { amount: 100 * (i + 1) }, { summary: `付第 ${i + 1} 筆貨款` })
    if (r.status !== 'awaiting_approval') throw new Error('應該進待確認')
    ids.push(r.approvalId)
  }
  const meet = createOwnerMeeting({ core: base.core, runner, now: () => new Date(t) })
  return { ...base, run, ids, meet, advance: (ms: number) => { t += ms }, at: () => t }
}

forEachStore((make) => {
  describe('createOwnerMeeting', () => {
    it('開會：議程＝所有待確認、全站一場；用講的決定、真人說話一定有人回、沒有按鈕', async () => {
      const r = await room(await make())
      const { meeting } = await r.meet.open('owner_a')
      expect((meeting.agenda as M.AgendaItem[]).map((a) => a.decision_id).sort()).toEqual([...r.ids].sort())
      expect((await r.meet.open('owner_b')).created).toBe(false)
      // 一般發言（不是決定）：主持人一定回（沒有 AI 用固定句）
      const reply = await r.meet.say(meeting.id, 'owner_a', '這筆貨款是哪家廠商？')
      expect(reply.map((x) => x.speaker)).toEqual(['owner_a', 'coo'])
      // 用講的同意第一件 → 真的執行、介紹下一件
      const out = await r.meet.say(meeting.id, 'owner_a', '這件同意')
      expect(out.some((x) => x.kind === 'decision' && x.text.startsWith('同意'))).toBe(true)
      expect(out.some((x) => x.kind === 'intro' && x.text.startsWith('第 2／2 件'))).toBe(true)
      expect(r.run).toHaveBeenCalledTimes(1)
      // 不是決定人說「同意」不算
      await r.meet.say(meeting.id, 'staff', '同意')
      expect(r.run).toHaveBeenCalledTimes(1)
      // 「不同意」＝駁回 → 全部有結論 → 總結散會
      const end = await r.meet.say(meeting.id, 'owner_a', '不同意')
      expect(end.at(-1)?.kind).toBe('summary')
      const st = await r.meet.state(meeting.id)
      expect(st.meeting.status).toBe('closed')
      expect(st.messages.every((x) => !(x.meta as { buttons?: unknown } | null)?.buttons)).toBe(true)
    })

    it('否定詞交 AI 判斷；AI 判成同意要先確認才執行；沒有 AI 就請他講清楚，不亂執行', async () => {
      const runner: AiRunner = async (req) => ({ text: req.purpose === 'team:meeting:intent' ? '{"decide":"approve","reason":"不要駁回就是同意"}' : '{}' })
      const r = await room(await make(), 1, runner)
      const { meeting } = await r.meet.open('owner_a')
      const ask = await r.meet.say(meeting.id, 'owner_a', '不要駁回')
      expect(r.run).not.toHaveBeenCalled() // AI 判讀的同意不直接執行
      expect(ask.at(-1)?.text).toMatch(/我理解你的意思是「同意」.*確定/)
      // 別人說「確定」不算；本人明講確定才執行
      await r.meet.say(meeting.id, 'staff', '確定')
      expect(r.run).not.toHaveBeenCalled()
      await r.meet.say(meeting.id, 'owner_a', '確定')
      expect(r.run).toHaveBeenCalledTimes(1)
      const r2 = await room(await make(), 1)
      const m2 = (await r2.meet.open('owner_a')).meeting
      const out = await r2.meet.say(m2.id, 'owner_a', '不要駁回')
      expect(out.at(-1)?.text).toMatch(/要同意、駁回，還是再討論？/)
      expect(r2.run).not.toHaveBeenCalled()
    })

    it('停 15 秒出結論並問那句；繼續討論後要有新的發言才再出、相似的不重出', async () => {
      const runner: AiRunner = async (req) => ({ text: req.purpose === 'team:meeting:conclude' ? '{"recommend":"approve","reason":"金額小、廠商已交貨","risk":"無"}' : '好的，這筆是 A 廠商的貨款。' })
      const r = await room(await make(), 1, runner)
      const { meeting } = await r.meet.open('owner_a')
      expect(await r.meet.tick(meeting.id)).toBe('idle') // 才剛介紹完
      r.advance(16_000)
      expect(await r.meet.tick(meeting.id)).toBe('concluded')
      let msgs = (await r.meet.state(meeting.id)).messages
      expect(msgs.at(-1)).toMatchObject({ kind: 'conclusion' })
      expect(msgs.at(-1)?.text).toContain('要同意、駁回，還是再討論？')
      await r.meet.say(meeting.id, 'owner_a', '再討論一下')
      r.advance(16_000)
      expect(await r.meet.tick(meeting.id)).toBe('idle') // 沒有新的真人發言，不再出
      await r.meet.say(meeting.id, 'owner_a', '廠商以前有遲交過嗎')
      r.advance(16_000)
      expect(await r.meet.tick(meeting.id)).toBe('concluded')
      msgs = (await r.meet.state(meeting.id)).messages
      expect(msgs.filter((x) => x.kind === 'conclusion')).toHaveLength(1) // 跟上一張一樣 → 不出卡
      expect(msgs.at(-1)?.text).toMatch(/看法跟剛才一樣/)
    })

    it('兩位決定人都在要一致；一人投了等另一位；分歧回討論', async () => {
      const r = await room(await make(), 1)
      const { meeting } = await r.meet.open('owner_a')
      await r.meet.seen(meeting.id, 'owner_b')
      const w = await r.meet.say(meeting.id, 'owner_a', '這件同意')
      expect(w.at(-1)?.text).toMatch(/owner_b 也在會議室/)
      expect(r.run).not.toHaveBeenCalled()
      await r.meet.say(meeting.id, 'owner_b', '駁回')
      expect((await r.meet.state(meeting.id)).messages.at(-1)?.text).toMatch(/決定不一樣/)
      await r.meet.say(meeting.id, 'owner_a', '這件同意')
      await r.meet.say(meeting.id, 'owner_b', '這件同意')
      expect(r.run).toHaveBeenCalledTimes(1)
    })

    it('等另一位決定人：他離開了，tick 照在場的人的票執行（主持人說了就要做到）', async () => {
      const r = await room(await make(), 1)
      const { meeting } = await r.meet.open('owner_a')
      await r.meet.seen(meeting.id, 'owner_b')
      expect((await r.meet.say(meeting.id, 'owner_a', '這件同意')).at(-1)?.text).toMatch(/他離開了就照你的決定/)
      expect(await r.meet.tick(meeting.id)).not.toBe('decided') // owner_b 還在：繼續等
      expect(r.run).not.toHaveBeenCalled()
      r.advance(20_000) // owner_b 超過 15 秒沒看這場＝離開；owner_a 還在
      await r.meet.seen(meeting.id, 'owner_a')
      expect(await r.meet.tick(meeting.id)).toBe('decided')
      expect(r.run).toHaveBeenCalledTimes(1)
      expect((await r.store.getApproval(r.ids[0]))?.status).toBe('approved')
      expect(await r.meet.tick(meeting.id)).toBe('closed') // 只有一件、做完散會；不會再執行一次
      expect(r.run).toHaveBeenCalledTimes(1)
    })

    it('繼續討論＝之前的票作廢：之後只有一人說一聲不會照舊票執行', async () => {
      const r = await room(await make(), 1)
      const { meeting } = await r.meet.open('owner_a')
      await r.meet.seen(meeting.id, 'owner_b')
      await r.meet.say(meeting.id, 'owner_b', '這件同意')
      await r.meet.say(meeting.id, 'owner_a', '再討論一下')
      const item = ((await r.meet.state(meeting.id)).meeting.agenda as M.AgendaItem[])[0]
      expect(item.record?.votes ?? {}).toEqual({})
      // 繼續討論後 owner_a 說同意：owner_b 還在、要等他重新表態，不能照 owner_b 舊的那票直接執行
      const w = await r.meet.say(meeting.id, 'owner_a', '這件同意')
      expect(w.at(-1)?.text).toMatch(/owner_b 也在會議室/)
      expect(r.run).not.toHaveBeenCalled()
    })

    it('議程樂觀鎖：拿舊版本寫議程會失敗（同時投票不會互相蓋掉）', async () => {
      const r = await room(await make(), 1)
      const { meeting } = await r.meet.open('owner_a')
      const v = (await r.store.getMeeting(meeting.id))!.agenda_version
      expect(await r.store.updateMeeting(meeting.id, { agenda: meeting.agenda }, { ifAgendaVersion: v })).toBe(true)
      expect(await r.store.updateMeeting(meeting.id, { agenda: [] }, { ifAgendaVersion: v })).toBe(false)
      expect((await r.store.getMeeting(meeting.id))!.agenda).toHaveLength(1)
      expect((await r.store.getMeeting(meeting.id))!.agenda_version).toBe(v + 1)
      // 沒改 agenda 的更新不動版本
      await r.store.updateMeeting(meeting.id, { last_human_at: new Date().toISOString() })
      expect((await r.store.getMeeting(meeting.id))!.agenda_version).toBe(v + 1)
    })

    it('兩位決定人幾乎同時投票：兩票都記到，照一致的票執行一次', async () => {
      const r = await room(await make(), 1)
      const { meeting } = await r.meet.open('owner_a')
      await r.meet.seen(meeting.id, 'owner_b')
      await Promise.all([r.meet.say(meeting.id, 'owner_a', '這件同意'), r.meet.say(meeting.id, 'owner_b', '這件同意')])
      await r.meet.tick(meeting.id)
      expect(r.run).toHaveBeenCalledTimes(1)
      expect((await r.store.getApproval(r.ids[0]))?.status).toBe('approved')
    })

    it('30 分鐘沒有真人在自動散會，沒決定的留在待確認；會議中會外按鈕被擋', async () => {
      const r = await room(await make(), 2)
      const { meeting } = await r.meet.open('owner_a')
      expect((await r.meet.decideOutside(r.ids[0], 'approve', '', 'owner_a')).message).toMatch(/在會議中/)
      r.advance(31 * 60_000)
      expect(await r.meet.tick(meeting.id)).toBe('closed')
      const st = await r.meet.state(meeting.id)
      expect(st.meeting).toMatchObject({ status: 'closed', closed_reason: 'idle' })
      expect(st.messages.at(-1)?.text).toMatch(/自動散會。還沒決定的 2 件留在待確認/)
      expect((await r.store.getApproval(r.ids[0]))?.status).toBe('pending')
      expect((await r.meet.decideOutside(r.ids[0], 'approve', '', 'owner_a')).ok).toBe(true) // 散會後清單按鈕可以用
      expect(r.run).toHaveBeenCalledTimes(1)
    })
  })
})
