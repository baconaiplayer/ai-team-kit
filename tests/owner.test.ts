import { describe, expect, it, vi } from 'vitest'
import { owner, type ProjectConfig } from '../packages/core'
import { setup } from './helpers/setup'
import { forEachStore, type Harness } from './helpers/harness'

const { voteOutcome, presentDeciders, isDecider, validateDecisionMeta, escalationRoute, ownerTypeOf, decide, listPending } = owner

async function pendingSpend(h: Harness, over: Partial<ProjectConfig> = {}) {
  const run = vi.fn(async (i: unknown) => ({ ran: i }))
  const ctx = await setup({ actionOwnerTypes: { pay: 'spend' }, ...over }, { tools: { pay: 'L1' } }, { harness: h })
  ctx.core.registerAction('pay', { ownerType: null, run })
  const r = await ctx.core.act('ops', 'pay', { amount: 100 })
  if (r.status !== 'awaiting_approval') throw new Error('應該進待確認')
  return { ...ctx, run, r }
}

forEachStore((make) => {
  describe('同意／駁回只有決定人', () => {
    it('不是決定人：forbidden、不執行', async () => {
      const { core, run, r, store } = await pendingSpend(await make())
      expect(await core.approve(r.approvalId, { by: 'someone' })).toMatchObject({ status: 'forbidden' })
      expect(await core.reject(r.approvalId, { by: 'someone' })).toMatchObject({ status: 'forbidden' })
      expect(run).not.toHaveBeenCalled()
      expect((await store.getApproval(r.approvalId))?.status).toBe('pending')
    })

    it('決定人同意：同一支 handler 執行、任務收成 done、不能同意兩次', async () => {
      const { core, run, r, store, notes } = await pendingSpend(await make())
      const res = await core.approve(r.approvalId, { by: 'owner_b' })
      expect(res.status).toBe('done')
      expect(run).toHaveBeenCalledTimes(1)
      expect((await store.getTask(r.taskId))?.status).toBe('done')
      expect(notes.at(-1)?.kind).toBe('approved')
      expect(await core.approve(r.approvalId, { by: 'owner_a' })).toMatchObject({ status: 'not_pending' })
      expect(run).toHaveBeenCalledTimes(1)
    })

    it('決定人改了參數才同意：記 modified_by_owner', async () => {
      const { core, run, r, store } = await pendingSpend(await make())
      const res = await core.approve(r.approvalId, { by: 'owner_a', editedInput: { amount: 50 } })
      if (res.status !== 'done') throw new Error('應該做完')
      expect(run).toHaveBeenCalledWith({ amount: 50 }, expect.anything())
      expect((await store.getAction(res.actionId))?.modified_by_owner).toBe(true)
    })

    it('駁回：不執行、任務 cancelled', async () => {
      const { core, run, r, store } = await pendingSpend(await make())
      expect((await core.reject(r.approvalId, { by: 'owner_a', reason: '先不要' })).status).toBe('rejected')
      expect(run).not.toHaveBeenCalled()
      expect((await store.getTask(r.taskId))?.status).toBe('cancelled')
    })

    it('過期的不執行', async () => {
      let t = Date.now()
      const { core } = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make(), now: () => new Date(t) })
      const run = vi.fn(async () => 1)
      core.registerAction('pay', { ownerType: null, run })
      const r = await core.act('ops', 'pay', {})
      if (r.status !== 'awaiting_approval') throw new Error('應該進待確認')
      t += 25 * 3600_000
      expect(await core.approve(r.approvalId, { by: 'owner_a' })).toMatchObject({ status: 'expired' })
      expect(run).not.toHaveBeenCalled()
    })

    it('expireStaleApprovals：收件匣的任務交營運長重送，其他收掉', async () => {
      let t = Date.now()
      const { core, store } = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make(), now: () => new Date(t) })
      core.registerAction('pay', { ownerType: null, run: async () => 1 })
      const a = await core.act('ops', 'pay', {})
      const inboxTask = await core.createTask({ createdBy: 'system', assignee: 'ops', type: 'chore', title: '收件匣的' })
      await store.updateTask(inboxTask.id, { inbox_at: new Date(t).toISOString() })
      await core.act('ops', 'pay', {}, { taskId: inboxTask.id })
      t += 25 * 3600_000
      expect(await core.expireStaleApprovals()).toBe(2)
      if (a.status !== 'awaiting_approval') throw new Error()
      expect((await store.getTask(a.taskId))?.status).toBe('cancelled')
      expect(await store.getTask(inboxTask.id)).toMatchObject({ status: 'todo', assignee: 'coo' })
    })
  })

  describe('decide（會議外，一人生效）', () => {
    it('任何一位決定人同意就執行', async () => {
      const { core, run, r } = await pendingSpend(await make())
      expect(await decide(core, r.approvalId, 'approve', '', 'owner_b')).toMatchObject({ ok: true, executed: true })
      expect(run).toHaveBeenCalledTimes(1)
    })

    it('不是決定人擋', async () => {
      const { core, run, r } = await pendingSpend(await make())
      expect(await decide(core, r.approvalId, 'approve', '', 'staff')).toMatchObject({ ok: false })
      expect(run).not.toHaveBeenCalled()
    })

    it('退回修改：要寫原因、任務回 todo 帶意見', async () => {
      const { core, r, store } = await pendingSpend(await make())
      expect((await decide(core, r.approvalId, 'revise', '', 'owner_a')).ok).toBe(false)
      expect((await decide(core, r.approvalId, 'revise', '金額太高', 'owner_a')).ok).toBe(true)
      const t = await store.getTask(r.taskId)
      expect(t?.status).toBe('todo')
      expect((t?.payload as { owner_feedback: string }).owner_feedback).toBe('金額太高')
    })

    it('listPending 只列有白話三段的授權事項', async () => {
      const { core } = await pendingSpend(await make())
      const list = await listPending(core)
      expect(list).toHaveLength(1)
      expect(list[0].type).toBe('spend')
    })
  })
})

describe('voteOutcome（會議：兩位在場要一致、一人在場一人生效）', () => {
  const D = ['owner_a', 'owner_b']
  const v = (action: 'approve' | 'reject' | 'revise') => ({ action, at: new Date().toISOString() })

  it('兩位都在場、只有一位投：等另一位', () => {
    expect(voteOutcome({ owner_a: v('approve') }, ['owner_a', 'owner_b'], D)).toEqual({ kind: 'wait', waitingFor: ['owner_b'] })
  })
  it('兩位都在場、都同意：執行', () => {
    expect(voteOutcome({ owner_a: v('approve'), owner_b: v('approve') }, D, D)).toMatchObject({ kind: 'execute', action: 'approve' })
  })
  it('兩位不一致：分歧、不執行', () => {
    expect(voteOutcome({ owner_a: v('approve'), owner_b: v('reject') }, D, D)).toEqual({ kind: 'split' })
  })
  it('只有一人在場：一人生效', () => {
    expect(voteOutcome({ owner_a: v('reject') }, ['owner_a'], D)).toMatchObject({ kind: 'execute', action: 'reject' })
  })
  it('不是決定人的票不算', () => {
    expect(voteOutcome({ staff: v('approve') }, ['staff'], D)).toEqual({ kind: 'wait', waitingFor: [] })
    expect(voteOutcome({ owner_a: v('approve'), staff: v('reject') }, ['owner_a'], D)).toMatchObject({ kind: 'execute', action: 'approve' })
  })
  it('presentDeciders：只算 15 秒內有看的決定人', () => {
    const now = Date.now()
    const ps = [
      { name: 'owner_a', seen_at: new Date(now - 5_000).toISOString() },
      { name: 'owner_b', seen_at: new Date(now - 60_000).toISOString() },
      { name: 'staff', seen_at: new Date(now).toISOString() },
    ]
    expect(presentDeciders(ps, now, D)).toEqual(['owner_a'])
  })
  it('isDecider 照專案設定', () => {
    expect(isDecider(D, 'owner_a')).toBe(true)
    expect(isDecider(D, 'x')).toBe(false)
    expect(isDecider(D, null)).toBe(false)
  })
})

describe('白話三段與分流', () => {
  it('缺段或只有代號的不收', () => {
    expect(validateDecisionMeta({ type: 'spend', title: 'buy_ads', why: '', effect: '', scope: '', revertible: false }).ok).toBe(false)
    const ok = validateDecisionMeta({ type: 'spend', title: '買一個月的廣告', why: '新品要曝光一下', effect: '同意後花三千元投廣告', scope: '只有這一檔新品', revertible: false })
    expect(ok.ok).toBe(true)
  })
  it('種類不在清單記成 other', () => {
    const r = validateDecisionMeta({ type: 'whatever', title: '買一個月的廣告', why: '新品要曝光一下', effect: '同意後花三千元投廣告', scope: '只有這一檔新品', revertible: true })
    expect(r.ok && r.meta.type).toBe('other')
  })
  it('escalationRoute：屬於五種送老闆、不屬於的自己做或派人或結案', () => {
    expect(escalationRoute({ reason: 'spend', followupAction: 'x' })).toEqual({ route: 'owner', type: 'spend' })
    expect(escalationRoute({ followupAction: 'x', followupLevel: 'L3' })).toEqual({ route: 'run' })
    expect(escalationRoute({ followupAction: 'x', followupLevel: 'L1' })).toEqual({ route: 'delegate' })
    expect(escalationRoute({})).toEqual({ route: 'close' })
    expect(escalationRoute({ reason: 'delete' })).toEqual({ route: 'manual', type: 'delete' })
  })
  it('ownerTypeOf：核心內建分類、專案分類、函式分類', () => {
    expect(ownerTypeOf('refund')).toBe('customer_rights')
    expect(ownerTypeOf('x', {}, { actionOwnerTypes: { x: (i) => (i.big ? 'spend' : null) }, ownerTypesExtra: [] })).toBeNull()
    expect(ownerTypeOf('x', { big: true }, { actionOwnerTypes: { x: (i) => (i.big ? 'spend' : null) }, ownerTypesExtra: [] })).toBe('spend')
  })
})
