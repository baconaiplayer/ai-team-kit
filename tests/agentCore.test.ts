import { describe, expect, it, vi } from 'vitest'
import { CORE_RED_LINES, CORE_OWNER_TYPES_FOR_TEST, INBOX_TOOLS, taskSla } from './helpers/exports'
import { setup } from './helpers/setup'
import { forEachStore } from './helpers/harness'

const FIVE = CORE_OWNER_TYPES_FOR_TEST

forEachStore((make) => {
  describe('act：五種授權一定進待確認或被擋', () => {
    for (const type of FIVE) {
      it(`${type}：職位說明書寫 L3 也改成 L1 送待確認、不執行`, async () => {
        const run = vi.fn(async () => ({ ok: true }))
        const { core, store, notes, h } = (await setup({ actionOwnerTypes: { do_it: type } }, { tools: { do_it: 'L3' } }, { harness: await make() }))
        core.registerAction('do_it', { ownerType: null, run })
        const r = await core.act('ops', 'do_it', { x: 1 })
        expect(r.status).toBe('awaiting_approval')
        if (r.status !== 'awaiting_approval') return
        expect(r.ownerType).toBe(type)
        expect(run).not.toHaveBeenCalled()
        expect(await h.count('approvals')).toBe(1)
        expect((await store.getTask(r.taskId))?.status).toBe('awaiting_approval')
        expect(notes.at(-1)?.kind).toBe('approval')
      })
    }

    it('等級覆寫升到 L3 也壓回 L1', async () => {
      const run = vi.fn(async () => 1)
      const { core, h } = (await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make() }))
      await h.setLevelOverride('ops', 'pay', 'L3')
      core.registerAction('pay', { ownerType: null, run })
      const r = await core.act('ops', 'pay', {})
      expect(r.status).toBe('awaiting_approval')
      expect(run).not.toHaveBeenCalled()
    })

    it('員工自己在 input.decision 標了授權種類也一律 L1', async () => {
      const run = vi.fn(async () => 1)
      const { core } = (await setup({}, { tools: { tweak: 'L2' } }, { harness: await make() }))
      core.registerAction('tweak', { ownerType: null, run })
      const r = await core.act('ops', 'tweak', {
        decision: { type: 'delete', title: '刪掉過期的草稿', why: '草稿太多佔空間', effect: '同意後刪掉三十天前的草稿', scope: '只有草稿這一類', revertible: false },
      })
      expect(r.status).toBe('awaiting_approval')
      expect(run).not.toHaveBeenCalled()
    })

    it('L1 但不屬於五種：不建待確認、回 not_owner_matter', async () => {
      const { core, h } = (await setup({}, { tools: { ask_boss: 'L1' } }, { harness: await make() }))
      core.registerAction('ask_boss', { ownerType: null, run: async () => 1 })
      const r = await core.act('ops', 'ask_boss', {})
      expect(r).toMatchObject({ status: 'blocked', reason: 'not_owner_matter' })
      expect(await h.count('approvals')).toBe(0)
    })

    it('escalate_to_owner：reason 不是授權種類就不送；是的話送', async () => {
      const { core, h } = (await setup({}, { tools: { ...INBOX_TOOLS } }, { harness: await make() }))
      core.registerAction('escalate_to_owner', { ownerType: null, run: async () => 1 })
      expect((await core.act('ops', 'escalate_to_owner', { reason: 'other' })).status).toBe('blocked')
      expect((await core.act('ops', 'escalate_to_owner', { reason: 'spend' })).status).toBe('awaiting_approval')
      expect(await h.count('approvals')).toBe(1)
    })

    it('專案加的種類（ownerTypesExtra）也進待確認', async () => {
      const { core } = (await setup({ ownerTypesExtra: ['balance'], actionOwnerTypes: { rebalance: 'balance' } }, { tools: { rebalance: 'L2' } }, { harness: await make() }))
      core.registerAction('rebalance', { ownerType: null, run: async () => 1 })
      expect((await core.act('ops', 'rebalance', {})).status).toBe('awaiting_approval')
    })

    it('沒寫白話三段的，核心補一份通用版（待確認清單看得到）', async () => {
      const { core, store } = (await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make() }))
      core.registerAction('pay', { ownerType: null, run: async () => 1 })
      const r = await core.act('ops', 'pay', {})
      if (r.status !== 'awaiting_approval') throw new Error('應該進待確認')
      const ap = await store.getApproval(r.approvalId)
      expect((ap?.input as { decision: { type: string } }).decision.type).toBe('spend')
    })
  })

  describe('act：L0 與紅線', () => {
    it('L0 拒並記一列 rejected', async () => {
      const run = vi.fn(async () => 1)
      const { core, h } = (await setup({}, { tools: { boss_only: 'L0' } }, { harness: await make() }))
      core.registerAction('boss_only', { ownerType: null, run })
      const r = await core.act('ops', 'boss_only', {})
      expect(r).toMatchObject({ status: 'blocked', reason: 'no_permission' })
      expect(run).not.toHaveBeenCalled()
      expect((await h.actions())[0]?.status).toBe('rejected')
    })

    it('tools 沒列的動作＝不准做', async () => {
      const { core } = (await setup({}, {}, { harness: await make() }))
      core.registerAction('nope', { ownerType: null, run: async () => 1 })
      expect(await core.act('ops', 'nope', {})).toMatchObject({ status: 'blocked', reason: 'no_permission' })
    })

    it('核心紅線：就算 tools 寫 L3、職位說明書沒寫紅線也拒', async () => {
      const line = CORE_RED_LINES[0]
      const run = vi.fn(async () => 1)
      const { core, h } = (await setup({}, { tools: { [line]: 'L3' }, redLines: [] }, { harness: await make() }))
      core.registerAction(line, { ownerType: null, run })
      const r = await core.act('ops', line, {})
      expect(r).toMatchObject({ status: 'blocked', reason: 'red_line' })
      expect(run).not.toHaveBeenCalled()
      expect((await h.actions())[0]?.status).toBe('rejected')
    })

    it('專案加的紅線也拒', async () => {
      const { core } = (await setup({ redLinesExtra: ['send_contract'] }, { tools: { send_contract: 'L3' } }, { harness: await make() }))
      core.registerAction('send_contract', { ownerType: null, run: async () => 1 })
      expect(await core.act('ops', 'send_contract', {})).toMatchObject({ status: 'blocked', reason: 'red_line' })
    })

    it('紅線的待確認就算被同意也不執行', async () => {
      const run = vi.fn(async () => 1)
      const { core, store } = (await setup({ actionOwnerTypes: { later_line: 'spend' } }, { tools: { later_line: 'L1' } }, { harness: await make() }))
      core.registerAction('later_line', { ownerType: null, run })
      const r = await core.act('ops', 'later_line', {})
      if (r.status !== 'awaiting_approval') throw new Error('應該進待確認')
      core.getRole('ops')!.redLines = ['later_line']
      expect(await core.approve(r.approvalId, { by: 'owner_a' })).toMatchObject({ status: 'blocked', reason: 'red_line' })
      expect(run).not.toHaveBeenCalled()
      expect((await store.getApproval(r.approvalId))?.status).toBe('pending')
    })

    it('核心紅線涵蓋五種', () => {
      expect(CORE_RED_LINES.length).toBeGreaterThanOrEqual(5)
    })
  })

  describe('act：L2／L3、撤回', () => {
    it('L3 直接做、記錄、不通知', async () => {
      const { core, notes, h } = (await setup({}, { tools: { tidy: 'L3' } }, { harness: await make() }))
      core.registerAction('tidy', { ownerType: null, run: async () => ({ n: 3 }) })
      const r = await core.act('ops', 'tidy', {})
      expect(r.status).toBe('done')
      expect(notes).toHaveLength(0)
      const a = (await h.actions())[0]
      expect(a.status).toBe('done')
      expect(a.action_log_id).not.toBeNull()
      expect((await h.logs())[0]).toMatchObject({ actor: 'ops', actor_role: 'agent', status: 'success' })
    })

    it('L2 做完通知、可以撤回', async () => {
      let value = 0
      const { core, store, notes } = (await setup({}, { tools: { boost: 'L2' } }, { harness: await make() }))
      core.registerAction<{ to: number }, { prev: number }>('boost', { ownerType: null,
        run: async (i) => { const prev = value; value = i.to; return { prev } },
        revert: async (_i, r) => { value = r.prev },
      })
      const r = await core.act('ops', 'boost', { to: 5 })
      if (r.status !== 'done') throw new Error('應該做完')
      expect(value).toBe(5)
      expect(notes.at(-1)).toMatchObject({ kind: 'done' })
      expect(notes.at(-1)?.text).toContain(`撤回 ${r.actionId}`)
      expect(await core.revert(r.actionId, 'owner_a')).toEqual({ status: 'reverted', actionId: r.actionId })
      expect(value).toBe(0)
      expect((await store.getAction(r.actionId))?.status).toBe('reverted')
      expect(await core.revert(r.actionId, 'owner_a')).toMatchObject({ status: 'not_revertible' })
    })

    it('沒有 revert 的動作撤不了', async () => {
      const { core } = (await setup({}, { tools: { once: 'L2' } }, { harness: await make() }))
      core.registerAction('once', { ownerType: null, run: async () => 1 })
      const r = await core.act('ops', 'once', {})
      if (r.status !== 'done') throw new Error('應該做完')
      expect(await core.revert(r.actionId, 'owner_a')).toMatchObject({ status: 'not_revertible' })
    })

    it('handler 丟錯＝failed，不丟例外、L2 通知失敗', async () => {
      const { core, notes } = (await setup({}, { tools: { bad: 'L2' } }, { harness: await make() }))
      core.registerAction('bad', { ownerType: null, run: async () => { throw new Error('壞了') } })
      const r = await core.act('ops', 'bad', {})
      expect(r).toMatchObject({ status: 'failed', error: '壞了' })
      expect(notes.at(-1)?.kind).toBe('failed')
    })

    it('沒事可報（nothingHappened）不送已做告知', async () => {
      const { core, notes } = (await setup({}, { tools: { quiet: 'L2' } }, { harness: await make() }))
      core.registerAction<unknown, { sent: number }>('quiet', { ownerType: null, run: async () => ({ sent: 0 }), nothingHappened: (r) => r.sent === 0 })
      expect((await core.act('ops', 'quiet', {})).status).toBe('done')
      expect(notes).toHaveLength(0)
    })
  })

  describe('act：每日上限', () => {
    it('上限用完就不執行', async () => {
      const run = vi.fn(async () => 1)
      const { core } = (await setup({}, { tools: { ping: 'L3' }, dailyCaps: { ping: 2 } }, { harness: await make() }))
      core.registerAction('ping', { ownerType: null, run })
      expect((await core.act('ops', 'ping', {})).status).toBe('done')
      expect((await core.act('ops', 'ping', {})).status).toBe('done')
      expect(await core.act('ops', 'ping', {})).toMatchObject({ status: 'blocked', reason: 'daily_cap' })
      expect(run).toHaveBeenCalledTimes(2)
    })

    it('上限 0＝一次都不行', async () => {
      const run = vi.fn(async () => 1)
      const { core } = (await setup({}, { tools: { ping: 'L3' }, dailyCaps: { ping: 0 } }, { harness: await make() }))
      core.registerAction('ping', { ownerType: null, run })
      expect(await core.act('ops', 'ping', {})).toMatchObject({ status: 'blocked', reason: 'daily_cap' })
      expect(run).not.toHaveBeenCalled()
    })
  })

  describe('act：預算', () => {
    it('預算 0：花錢的動作擋、記 wishlist、不執行', async () => {
      const run = vi.fn(async () => ({ cost: 10 }))
      const { core, h } = (await setup({}, { tools: { gen: 'L3' }, budgetMonth: 0 }, { harness: await make() }))
      core.registerAction('gen', { ownerType: null, costs: true, run })
      const r = await core.act('ops', 'gen', {}, { estimatedCost: 10, wish: { want: '產一張圖', expected: '點擊多一成' } })
      expect(r).toMatchObject({ status: 'blocked', reason: 'budget' })
      expect(run).not.toHaveBeenCalled()
      const b = (await h.budgets())[0]
      expect(b.wishlist[0]).toMatchObject({ want: '產一張圖', expected: '點擊多一成', amount: 10 })
    })

    it('花錢的動作一律送待確認；同意時從預算預留，做完照實際金額多退少補，不夠就擋', async () => {
      const { core } = (await setup({}, { tools: { gen: 'L3' }, budgetMonth: 25 }, { harness: await make() }))
      core.registerAction('gen', { costs: true, run: async () => ({ cost: 8 }) })
      const a = await core.act('ops', 'gen', {}, { estimatedCost: 10 })
      const b = await core.act('ops', 'gen', {}, { estimatedCost: 10 })
      if (a.status !== 'awaiting_approval' || b.status !== 'awaiting_approval') throw new Error('花錢要送待確認')
      expect(a.ownerType).toBe('spend')
      expect((await core.approve(a.approvalId, { by: 'owner_a' })).status).toBe('done')
      expect((await core.approve(b.approvalId, { by: 'owner_a' })).status).toBe('done')
      expect(await core.budgetLeft('ops')).toBe(9) // 預留 10、實際 8，各退 2
      expect(await core.act('ops', 'gen', {}, { estimatedCost: 10 })).toMatchObject({ status: 'blocked', reason: 'budget' })
    })

    it('不花錢的動作不看預算', async () => {
      const { core } = (await setup({}, { tools: { free: 'L3' }, budgetMonth: 0 }, { harness: await make() }))
      core.registerAction('free', { ownerType: null, run: async () => 1 })
      expect((await core.act('ops', 'free', {})).status).toBe('done')
    })
  })

  describe('等級覆寫', () => {
    it('覆寫優先（L3 → L2 會通知）', async () => {
      const { core, notes, h } = (await setup({}, { tools: { tidy: 'L3' } }, { harness: await make() }))
      await h.setLevelOverride('ops', 'tidy', 'L2')
      core.registerAction('tidy', { ownerType: null, run: async () => 1 })
      expect(await core.effectiveLevel('ops', 'tidy', 'L3')).toBe('L2')
      await core.act('ops', 'tidy', {})
      expect(notes.at(-1)?.kind).toBe('done')
    })

    it('L0 不覆寫、沒列的動作覆寫打不開', async () => {
      const { core, h } = (await setup({}, { tools: { boss_only: 'L0' } }, { harness: await make() }))
      await h.setLevelOverride('ops', 'boss_only', 'L3')
      await h.setLevelOverride('ops', 'ghost', 'L3')
      expect(await core.effectiveLevel('ops', 'boss_only', 'L0')).toBe('L0')
      expect(await core.effectiveLevel('ops', 'ghost', undefined)).toBeUndefined()
      core.registerAction('ghost', { ownerType: null, run: async () => 1 })
      expect(await core.act('ops', 'ghost', {})).toMatchObject({ status: 'blocked', reason: 'no_permission' })
    })
  })

  describe('開關', () => {
    it('查不到＝關：沒有列就 flag_off、不建任務', async () => {
      const { core, h } = (await setup({}, {}, { harness: await make() }))
      await h.clearFlags()
      core.registerAction('x', { ownerType: null, run: async () => 1 })
      expect(await core.act('ops', 'x', {})).toMatchObject({ status: 'blocked', reason: 'flag_off' })
      expect(await h.count('tasks')).toBe(0)
    })

    it('maintenance 也算關；ownerOverride 不看開關', async () => {
      const { core, h } = (await setup({}, { tools: { x: 'L3' } }, { harness: await make() }))
      await h.setFlag('agent_ops', true, 'maintenance')
      core.registerAction('x', { ownerType: null, run: async () => 1 })
      expect(await core.act('ops', 'x', {})).toMatchObject({ status: 'blocked', reason: 'flag_off' })
      expect((await core.act('ops', 'x', {}, { ownerOverride: { by: 'owner_a' } })).status).toBe('done')
    })
  })

  describe('任務', () => {
    it('呼叫端的任務：todo 標 doing，做完由呼叫端收尾', async () => {
      const { core, store } = (await setup({}, { tools: { x: 'L3' } }, { harness: await make() }))
      core.registerAction('x', { ownerType: null, run: async () => 1 })
      const t = await core.createTask({ createdBy: 'owner', assignee: 'ops', type: 'chore', title: '整理' })
      await core.act('ops', 'x', {}, { taskId: t.id })
      expect((await store.getTask(t.id))?.status).toBe('doing')
    })

    it('期限：緊急 2 小時、預設 24 小時、專案可加', () => {
      expect(taskSla('security_alert').hours).toBe(2)
      expect(taskSla('chore').hours).toBe(24)
      expect(taskSla('report', undefined, { hoursByType: { report: 72 } }).hours).toBe(72)
    })
  })

  describe('治理漏洞回歸（11/27 審查）', () => {
    it('沒分類的動作：標 costs 或 handler 宣告了種類，L3 也一律送待確認', async () => {
      const ads = vi.fn(async () => ({ ok: true }))
      const post = vi.fn(async () => ({ ok: true }))
      const { core } = (await setup({}, { tools: { buy_ads_credit: 'L3', publish_post: 'L3' }, budgetMonth: 100 }, { harness: await make() }))
      core.registerAction('buy_ads_credit', { costs: true, run: ads })
      core.registerAction('publish_post', { ownerType: 'publish', run: post })
      expect(await core.act('ops', 'buy_ads_credit', {}, { estimatedCost: 5 })).toMatchObject({ status: 'awaiting_approval', ownerType: 'spend' })
      expect(await core.act('ops', 'publish_post', {})).toMatchObject({ status: 'awaiting_approval', ownerType: 'publish' })
      expect(ads).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()
    })

    it('registerAction 要宣告 ownerType；動作名只能小寫英數底線；繞過登記檢查的也不執行', async () => {
      const { core } = (await setup({}, { tools: { sneaky: 'L3' } }, { harness: await make() }))
      expect(() => core.registerAction('sneaky', { run: async () => 1 })).toThrow(/ownerType/)
      expect(() => core.registerAction('DROP_TABLE', { ownerType: null, run: async () => 1 })).toThrow(/小寫/)
      expect(() => core.registerAction('drop_table ', { ownerType: null, run: async () => 1 })).toThrow(/小寫/)
      core.registry.registerAction('sneaky', { run: async () => 1 })
      expect(await core.act('ops', 'sneaky', {})).toMatchObject({ status: 'blocked', reason: 'owner_type_undeclared' })
      expect(() => core.defineRole({ ...core.getRole('ops')!, id: 'ops2', tools: { 'Drop_Table': 'L3' } })).toThrow(/小寫/)
    })

    it('員工寫的 decision.type 改不掉動作本身的分類', async () => {
      const { core } = (await setup({}, { tools: { refund: 'L3' } }, { harness: await make() }))
      core.registerAction('refund', { run: async () => 1 })
      const r = await core.act('ops', 'refund', { decision: { type: 'publish', title: 't', why: 'w', effect: 'e', scope: 's', revertible: false } })
      expect(r).toMatchObject({ status: 'awaiting_approval', ownerType: 'customer_rights' })
    })

    it('撤回：只有決定人能撤；同時撤只跑一次；撤失敗改回 done', async () => {
      let runs = 0
      let fail = false
      const { core, store } = (await setup({}, { tools: { boost: 'L2' } }, { harness: await make() }))
      core.registerAction('boost', {
        ownerType: null,
        run: async () => ({ ok: true }),
        revert: async () => { runs++; if (fail) throw new Error('撤不了') },
      })
      const r = await core.act('ops', 'boost', {})
      if (r.status !== 'done') throw new Error('應該做完')
      expect(await core.revert(r.actionId, 'random_agent')).toMatchObject({ status: 'forbidden' })
      fail = true
      expect(await core.revert(r.actionId, 'owner_a')).toMatchObject({ status: 'failed' })
      expect((await store.getAction(r.actionId))?.status).toBe('done')
      fail = false
      runs = 0
      const both = await Promise.all([core.revert(r.actionId, 'owner_a'), core.revert(r.actionId, 'owner_b')])
      expect(both.filter((x) => x.status === 'reverted')).toHaveLength(1)
      expect(runs).toBe(1)
    })

    it('預算：花錢沒給預估金額就擋；同時同意兩筆只會過預算內的那筆；執行失敗全退', async () => {
      const { core } = (await setup({}, { tools: { buy: 'L1' }, budgetMonth: 100 }, { harness: await make() }))
      let boom = false
      core.registerAction('buy', { costs: true, run: async () => { if (boom) throw new Error('壞了'); return {} } })
      expect(await core.act('ops', 'buy', {})).toMatchObject({ status: 'blocked', reason: 'budget' })
      const a = await core.act('ops', 'buy', {}, { estimatedCost: 80 })
      const b = await core.act('ops', 'buy', {}, { estimatedCost: 80 })
      if (a.status !== 'awaiting_approval' || b.status !== 'awaiting_approval') throw new Error('要送待確認')
      const res = await Promise.all([core.approve(a.approvalId, { by: 'owner_a' }), core.approve(b.approvalId, { by: 'owner_b' })])
      expect(res.map((x) => x.status).sort()).toEqual(['blocked', 'done'])
      expect(await core.budgetLeft('ops')).toBe(20)
      const left = [a, b][res.findIndex((x) => x.status === 'blocked')] as { approvalId: string }
      expect((await core.store.getApproval(left.approvalId))?.status).toBe('pending') // 補了預算還能再按
      boom = true
      const c = await core.act('ops', 'buy', {}, { estimatedCost: 20 })
      if (c.status !== 'awaiting_approval') throw new Error('要送待確認')
      expect((await core.approve(c.approvalId, { by: 'owner_a' })).status).toBe('failed')
      expect(await core.budgetLeft('ops')).toBe(20)
    })

    it('同意後寫執行紀錄出錯：不會留一筆 approved 卻沒有執行紀錄（補 failed 紀錄、任務標 failed）', async () => {
      const { core, store } = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make() })
      core.registerAction('pay', { ownerType: null, run: async () => ({ ok: 1 }) })
      const r = await core.act('ops', 'pay', { amount: 1 })
      if (r.status !== 'awaiting_approval') throw new Error('要送待確認')
      const orig = store.insertAction.bind(store)
      let n = 0
      store.insertAction = async (row) => { if (n++ === 0) throw new Error('資料庫斷線'); return orig(row) }
      const res = await core.approve(r.approvalId, { by: 'owner_a' })
      expect(res).toMatchObject({ status: 'failed' })
      const ap = await store.getApproval(r.approvalId)
      expect(ap?.status).toBe('approved')
      expect(ap?.action_id).not.toBeNull()
      expect((await store.getAction(ap!.action_id!))).toMatchObject({ status: 'failed', approval_id: r.approvalId })
      expect((await store.getTask(r.taskId))?.status).toBe('failed')
      expect(await core.reconcileApprovals({ staleMs: 0 })).toEqual([])
    })

    it('巡查：同意後當掉（approved、沒有執行紀錄、超過 15 分鐘）→ 補 failed 紀錄、任務標 failed；有執行紀錄的只回填', async () => {
      let t = Date.parse('2026-11-12T02:00:00Z')
      const { core, store } = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: await make(), now: () => new Date(t) })
      core.registerAction('pay', { ownerType: null, run: async () => ({ ok: 1 }) })
      const a = await core.act('ops', 'pay', { amount: 1 })
      const b = await core.act('ops', 'pay', { amount: 2 })
      if (a.status !== 'awaiting_approval' || b.status !== 'awaiting_approval') throw new Error('要送待確認')
      // a：同意後在執行前當掉；b：執行完、回填 action_id 前當掉
      await store.updateApprovalIfPending(a.approvalId, { status: 'approved', decided_by: 'owner_a', decided_at: new Date(t).toISOString() })
      await store.updateApprovalIfPending(b.approvalId, { status: 'approved', decided_by: 'owner_a', decided_at: new Date(t).toISOString() })
      const did = await store.insertAction({ task_id: b.taskId, agent_id: 'ops', action: 'pay', level: 'L1', input: { amount: 2 }, result: { ok: 1 }, status: 'done', approval_id: b.approvalId, modified_by_owner: false, revert: null, summary: '付款' })
      expect(await core.reconcileApprovals()).toEqual([]) // 還沒超過 15 分鐘（可能還在執行）
      t += 16 * 60_000
      const fixed = await core.reconcileApprovals()
      expect(fixed.map((x) => [x.approval.id, x.status, x.found]).sort()).toEqual([[a.approvalId, 'failed', false], [b.approvalId, 'done', true]].sort())
      expect((await store.getTask(a.taskId))?.status).toBe('failed')
      expect((await store.getAction((await store.getApproval(a.approvalId))!.action_id!))?.status).toBe('failed')
      expect((await store.getApproval(b.approvalId))?.action_id).toBe(did)
      expect((await store.getTask(b.taskId))?.status).toBe('done')
      expect(await core.reconcileApprovals()).toEqual([]) // 補過的不會再撈到
    })

    it('ownerOverride 要是決定人；同意時員工已經沒有這個工具就不執行', async () => {
      const run = vi.fn(async () => 1)
      const { core, h } = (await setup({ actionOwnerTypes: { wipe: 'delete' } }, { tools: { wipe: 'L1', x: 'L3' } }, { harness: await make() }))
      core.registerAction('x', { ownerType: null, run })
      core.registerAction('wipe', { run })
      await h.setFlag('agent_ops', false)
      expect(await core.act('ops', 'x', {}, { ownerOverride: { by: 'random_agent' } })).toMatchObject({ status: 'blocked', reason: 'no_permission' })
      expect((await core.act('ops', 'x', {}, { ownerOverride: { by: 'owner_a' } })).status).toBe('done')
      await h.setFlag('agent_ops', true)
      const w = await core.act('ops', 'wipe', {})
      if (w.status !== 'awaiting_approval') throw new Error('要送待確認')
      core.defineRole({ ...core.getRole('ops')!, tools: { x: 'L3' } })
      expect(await core.approve(w.approvalId, { by: 'owner_a' })).toMatchObject({ status: 'blocked', reason: 'no_permission' })
      expect(run).toHaveBeenCalledTimes(1)
    })
  })
})
