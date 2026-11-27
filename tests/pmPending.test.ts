/**
 * PM 對話框「你還有 N 件沒回」：討論會議草案、PM 問過還沒回的、待確認（只有決定人）；回「第 N 件照做／不用／駁回」就生效。
 */
import { describe, expect, it } from 'vitest'
import { createMeetingRooms, pm } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore } from './helpers/harness'
import { setup } from './helpers/setup'

describe('parsePendingRef', () => {
  it('第 N 件、全形數字、中文數字、圈數字、那件', () => {
    expect(pm.parsePendingRef('第 2 件不用')).toEqual({ n: 2, rest: '不用' })
    expect(pm.parsePendingRef('第２件：照做')).toEqual({ n: 2, rest: '照做' })
    expect(pm.parsePendingRef('第三項駁回')).toEqual({ n: 3, rest: '駁回' })
    expect(pm.parsePendingRef('① 照做')).toEqual({ n: 1, rest: '照做' })
    expect(pm.parsePendingRef('那件駁回')).toEqual({ n: 1, rest: '駁回' })
    expect(pm.parsePendingRef('那件事後來怎樣')).toBeNull()
    expect(pm.parsePendingRef('今天營收多少')).toBeNull()
    expect(pm.pendingHeadline([])).toBe('')
    expect(pm.pendingHeadline([{ n: 1, kind: 'decision', ref: 'x', title: 't', text: '' }])).toMatch(/1 件沒回（其中待確認 1 件）/)
  })
})

const WRAP = '{"decision":"先做最小版","action_items":[{"to":"cto","title":"做第一版","due_days":3}],"pending":""}'
const runner: AiRunner = async (req) => ({ text: req.purpose === 'team:meeting:wrapup' ? WRAP : '好', via: 'subscription' })

forEachStore((make) => {
  describe('createPmPending', () => {
    it('三種一起列、照順序編號；第 1 件照做＝草案派出去、PM 問題交回 PM、待確認照決定人規則', async () => {
      let t = Date.parse('2026-11-12T02:00:00Z')
      const s = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make(), now: () => new Date(t) })
      await s.h.ensureRoleRows(['pm'])
      for (const id of ['pm', 'cto']) { s.core.defineRole({ ...s.role, id, title: id, flagKey: `agent_${id}` }); await s.h.setFlag(`agent_${id}`, true) }
      s.core.registerAction('pay', { ownerType: null, run: async (i) => i })
      const rooms = createMeetingRooms({ core: s.core, runner, now: () => new Date(t) })
      const o = await rooms.openDiscussion({ by: 'owner_a', staff: ['cto'], topic: '會員分級' })
      if (!o.ok) throw new Error('x')
      t += 31 * 60_000
      await rooms.tick(o.id)
      const ask = await s.store.insertPmCommand({ text: '幫我看營收', created_by: 'owner_a', status: 'done', reply: '營收持平。要不要找行銷一起討論？', meta: { ask_owner: '要不要找行銷一起討論？' } })
      const pay = await s.core.act('ops', 'pay', { amount: 3 }, { summary: '付一筆貨款' })
      expect(pay.status).toBe('awaiting_approval')
      const pend = pm.createPmPending({ core: s.core, rooms, now: () => new Date(t) })
      const list = await pend.list('owner_a')
      expect(list.map((x) => [x.n, x.kind])).toEqual([[1, 'draft'], [2, 'ask'], [3, 'decision']])
      expect((await pend.list('someone')).map((x) => x.kind)).toEqual([]) // 不是決定人、沒有自己的東西
      expect(await pend.resolve('今天營收多少', { username: 'owner_a' })).toBeNull()
      expect(await pend.resolve('第 9 件照做', { username: 'owner_a' })).toMatchObject({ handled: true })
      const r1 = await pend.resolve('第 1 件照做', { username: 'owner_a' })
      expect(r1).toMatchObject({ handled: true })
      expect((r1 as { reply: string }).reply).toMatch(/照草案派出去了/)
      expect(await s.store.listTasks({ type: 'meeting_action', limit: 5 })).toHaveLength(1)
      // 同一份清單再說一次第 1 件：已經處理過 → 不動手、重新列
      const again = await pend.resolve('第 1 件照做', { username: 'owner_a' })
      expect((again as { reply: string }).reply).toMatch(/已經處理過或不在了.*重新列一次/s)
      expect(await s.store.listTasks({ type: 'meeting_action', limit: 5 })).toHaveLength(1)
      // 草案處理完從清單拿掉：重新列的剩 ask、decision
      const r2 = await pend.resolve('第 1 件：好，找行銷長', { username: 'owner_a' })
      expect(r2).toMatchObject({ handled: false })
      expect((r2 as { text: string }).text).toMatch(/回覆你之前問的/)
      expect((await s.store.getPmCommand(ask.id))?.meta).toHaveProperty('ask_answered_at')
      await pend.list('owner_a')
      const r3 = await pend.resolve('第 1 件同意', { username: 'owner_a' })
      expect((r3 as { reply: string }).reply).toMatch(/同意了/)
      expect(await pend.list('owner_a')).toHaveLength(0)
    })

    it('「第 N 件」對的是上次列給他看的清單：中間進來新的待確認、順序變了也不會同意到別件；太久沒列就重新列', async () => {
      let t = Date.parse('2026-11-12T02:00:00Z')
      const s = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make(), now: () => new Date(t) })
      const paid: unknown[] = []
      s.core.registerAction('pay', { ownerType: null, run: async (i) => { paid.push(i); return i } })
      const pend = pm.createPmPending({ core: s.core, now: () => new Date(t) })
      // 還沒列過：不動手、先列
      const a = await s.core.act('ops', 'pay', { amount: 1 }, { summary: '付 A 廠商' })
      const first = await pend.resolve('第 1 件同意', { username: 'owner_a' })
      expect((first as { reply: string }).reply).toMatch(/重新列一次/)
      expect(paid).toEqual([])
      const b = await s.core.act('ops', 'pay', { amount: 2 }, { summary: '付 B 廠商' })
      if (a.status !== 'awaiting_approval' || b.status !== 'awaiting_approval') throw new Error('應該進待確認')
      const shown = await pend.list('owner_a')
      expect(shown.map((x) => x.ref)).toEqual(expect.arrayContaining([a.approvalId, b.approvalId]))
      const firstShown = shown.find((x) => x.n === 1)!
      const second = shown.find((x) => x.n === 2)!
      // 列完之後第 1 件在會外被處理掉了：重算的清單原本的第 2 件變成第 1 件、第 2 件不存在
      await s.core.reject(firstShown.ref, { by: 'owner_b' })
      const r = await pend.resolve('第 2 件同意', { username: 'owner_a' })
      expect((r as { reply: string }).reply).toMatch(/同意了/)
      expect((await s.store.getApproval(second.ref))?.status).toBe('approved')
      // 列超過 30 分鐘：不動手、重新列
      const c = await s.core.act('ops', 'pay', { amount: 3 }, { summary: '付 C 廠商' })
      if (c.status !== 'awaiting_approval') throw new Error('x')
      await pend.list('owner_a')
      t += 31 * 60_000
      const late = await pend.resolve('第 1 件同意', { username: 'owner_a' })
      expect((late as { reply: string }).reply).toMatch(/一陣子以前列的.*重新列一次/s)
      expect((await s.store.getApproval(c.approvalId))?.status).toBe('pending')
    })
  })
})
