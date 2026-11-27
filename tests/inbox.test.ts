/**
 * 收件匣（K2-1）：假任務走完四種出路（做完／送決定人／缺工具轉技術長／拆小），巡查、營運長接手、額度守門、產出檢查。
 * AI 規劃器一律用假的 runner（不呼叫任何 AI）。記憶體版與 Postgres 版跑同一份。
 */
import { describe, expect, it, vi } from 'vitest'
import { ANY_INDUSTRY_RULE, createAiGuard, createInbox, INBOX_CAPS, INBOX_TOOLS, registerInboxActions, inbox as inboxNs, type AgentRole } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore, type Harness } from './helpers/harness'
import { baseRole, setup } from './helpers/setup'

type Script = Record<string, unknown | ((n: number, user: string) => unknown)>

/** 照任務類型回固定的計畫（JSON），記下每一次呼叫 */
function fakeRunner(script: Script) {
  const calls: { agentId: string; user: string; system: string; tier: string; difficulty?: string }[] = []
  const counts = new Map<string, number>()
  const runner: AiRunner = async (req) => {
    calls.push({ agentId: req.agentId, user: req.user, system: req.system, tier: req.tier, difficulty: req.difficulty })
    const type = req.user.match(/任務類型：(\S+)/)?.[1] ?? ''
    const n = (counts.get(type) ?? 0) + 1
    counts.set(type, n)
    const v = script[type]
    const out = typeof v === 'function' ? (v as (n: number, u: string) => unknown)(n, req.user) : v
    return { text: JSON.stringify(out ?? { plan: 'nothing' }), model: req.tier, via: 'subscription' }
  }
  return { runner, calls }
}

const role = (id: string, title: string, tools: AgentRole['tools'], over: Partial<AgentRole> = {}) =>
  baseRole({ id, title, flagKey: `agent_${id}`, tools: { ...INBOX_TOOLS, ...tools }, dailyCaps: { ...INBOX_CAPS }, ...over })

async function team(h: Harness, script: Script, o: { checker?: Parameters<typeof createInbox>[0]['checker']; guard?: boolean; now?: () => Date; alerts?: Parameters<typeof createInbox>[0]['alerts'] } = {}) {
  const base = await setup({ actionOwnerTypes: { pay_vendor: 'spend' } }, { tools: { ...INBOX_TOOLS, tidy: 'L3', pay_vendor: 'L1', post_notice: 'L3', boss_only: 'L0' }, dailyCaps: { ...INBOX_CAPS } }, { harness: h, now: o.now })
  const { core } = base
  core.defineRole(role('coo', '營運長', { reassign_task: 'L3' }))
  core.defineRole(role('cto', '技術長', {}))
  core.defineRole(role('writer', '文案', { write_report: 'L3' }))
  core.defineRole(role('fixer', '整理員', { cleanup: 'L3' }))
  await h.ensureRoleRows(['coo', 'cto', 'writer', 'fixer'])
  for (const id of ['coo', 'cto', 'writer', 'fixer']) await h.setFlag(`agent_${id}`, true)
  await h.setFlag('ai_local_dev', true)
  const ran = { tidy: vi.fn(async () => ({ cleaned: 3 })), pay: vi.fn(async (i: unknown) => ({ paid: i })), write: vi.fn(async () => ({ summary: '週報寫好了' })), post: vi.fn(async () => ({ posted: true })), cleanup: vi.fn(async () => ({ ok: 1 })) }
  core.registerAction('tidy', { ownerType: null, run: ran.tidy })
  core.registerAction('pay_vendor', { ownerType: null, run: ran.pay })
  core.registerAction('write_report', { ownerType: null, run: ran.write })
  core.registerAction('post_notice', { ownerType: null, run: ran.post })
  core.registerAction('cleanup', { ownerType: null, run: ran.cleanup })
  core.registerAction('boss_only', { ownerType: null, run: async () => 1 })
  const { runner, calls } = fakeRunner(script)
  const guard = o.guard ? createAiGuard({ store: h.store, timezone: 'Asia/Taipei', defaults: { day_calls: 2, month_calls: 100 } }) : undefined
  const inbox = createInbox({ core, runner, guard, checker: o.checker, now: o.now, alerts: o.alerts })
  registerInboxActions(core, inbox)
  for (const [n, d] of [['tidy', '整理資料'], ['pay_vendor', '付款給廠商'], ['write_report', '寫週報'], ['post_notice', '發公告'], ['cleanup', '清理']] as const) {
    inbox.registerToolSpec(n, { desc: d, input: '{}', ...(n === 'post_notice' ? { output: 'notice' } : {}) })
  }
  const task = (assignee: string, type: string, title = type, payload: Record<string, unknown> = {}) => core.createTask({ createdBy: 'owner', assignee, type, title, payload })
  return { ...base, inbox, runner, calls, ran, task }
}

const ownerPlan = { plan: 'owner', proposal: '要付給廠商一筆貨款三千元', title: '付廠商貨款三千元', why: '廠商交貨了要付款', effect: '同意後付三千元給廠商', scope: '只有這一筆貨款', revertible: false, reason: 'spend', followup: { action: 'pay_vendor', input: { amount: 3000 } } }

forEachStore((make) => {
  describe('四種出路', () => {
    it('做完：規劃器挑自己的工具，任務 done', async () => {
      const t = await team(await make(), { chore: { plan: 'act', action: 'tidy', input: {}, summary: '整理完了' } })
      const { id } = await t.task('ops', 'chore')
      const rep = await t.inbox.runInbox()
      expect(rep).toMatchObject([{ taskId: id, outcome: 'done' }])
      expect(t.ran.tidy).toHaveBeenCalledTimes(1)
      expect(await t.store.getTask(id)).toMatchObject({ status: 'done', attempts: 1 })
    })

    it('送決定人：只限授權種類，同意後照 followup 執行', async () => {
      const t = await team(await make(), { pay_task: ownerPlan })
      const { id } = await t.task('ops', 'pay_task')
      expect((await t.inbox.runInbox())[0].outcome).toBe('awaiting')
      expect(t.ran.pay).not.toHaveBeenCalled()
      const [ap] = await t.store.listApprovalsByTask(id)
      expect(ap).toMatchObject({ action: 'escalate_to_owner', status: 'pending' })
      expect(await t.core.approve(ap.id, { by: 'owner_a' })).toMatchObject({ status: 'done' })
      expect(t.ran.pay).toHaveBeenCalledWith({ amount: 3000 }, expect.anything())
      expect((await t.store.getTask(id))?.status).toBe('done')
    })

    it('owner 但不屬於授權種類：不建待確認，自己有工具就直接做', async () => {
      const t = await team(await make(), { odd: { ...ownerPlan, reason: 'other', title: '幫我整理一下資料', why: '資料很亂需要整理', effect: '同意後整理資料表', scope: '只有這個資料表', followup: { action: 'tidy', input: {} } } })
      const { id } = await t.task('ops', 'odd')
      expect((await t.inbox.runInbox())[0].outcome).toBe('done')
      expect(await t.store.listApprovalsByTask(id)).toEqual([])
      expect(t.ran.tidy).toHaveBeenCalled()
    })

    it('缺工具：派技術長 → 本機開發 → 寫好上線 → 原任務回來做完', async () => {
      const h = await make()
      const t = await team(h, {
        report: (n: number) => (n === 1 ? { plan: 'gap', tool: 'weekly_report', need: '產一份週報', kind: 'code' } : { plan: 'act', action: 'weekly_report', input: {}, summary: '週報產好了' }),
      })
      const { id } = await t.task('ops', 'report', '要一份週報')
      expect((await t.inbox.runInbox())[0].outcome).toBe('blocked_cto')
      expect(await t.store.getTask(id)).toMatchObject({ status: 'doing', blocked_on: 'cto' })
      const [bt] = await t.store.listTasks({ type: 'build_tool' })
      expect(bt).toMatchObject({ assignee: 'cto', parent_task_id: id })
      // 技術長那一場：要寫程式 → 排本機開發
      expect((await t.inbox.runInbox())[0]).toMatchObject({ taskId: bt.id, outcome: 'waiting_dev' })
      expect(await t.store.getTask(bt.id)).toMatchObject({ status: 'doing', blocked_on: 'dev' })
      // 本機工人拿走、寫好（commit），但還沒上線：巡查不動
      const now = new Date().toISOString()
      expect((await t.store.devClaim('mac', now))?.id).toBe(bt.id)
      await t.store.devDone(bt.id, { commit: 'abc', summary: '寫好了', files: ['agents/actions/ops.ts'] }, now)
      expect((await t.inbox.sweep()).toolLive).toEqual([])
      // 上線：程式有登記、職位說明書有列
      t.core.registerAction('weekly_report', { ownerType: null, run: async () => ({ summary: '週報' }) })
      t.core.getRole('ops')!.tools.weekly_report = 'L3'
      t.inbox.registerToolSpec('weekly_report', { desc: '產週報', input: '{}' })
      const sw = await t.inbox.sweep()
      expect(sw.toolLive).toEqual([bt.id])
      expect(sw.toolReturned).toEqual([id])
      expect(await t.store.getTask(id)).toMatchObject({ status: 'todo', blocked_on: null, assignee: 'ops' })
      expect((await t.inbox.runInbox())[0]).toMatchObject({ taskId: id, outcome: 'done' })
    })

    it('拆小：派給同事 → 子任務做完 → 帶結果回來收尾', async () => {
      const t = await team(await make(), {
        big: (n: number) => (n === 1 ? { plan: 'delegate', to: 'writer', title: '寫週報', detail: '這週的' } : { plan: 'close', summary: '週報由文案寫好了' }),
        delegated: { plan: 'act', action: 'write_report', input: {}, summary: '週報寫好了' },
      })
      const { id } = await t.task('ops', 'big', '整理一份週報')
      expect((await t.inbox.runInbox())[0].outcome).toBe('waiting_child')
      expect(await t.store.getTask(id)).toMatchObject({ blocked_on: 'child' })
      const rep2 = await t.inbox.runInbox()
      expect(rep2).toMatchObject([{ agent: 'writer', outcome: 'done' }])
      expect((await t.inbox.sweep()).childReturned).toEqual([id])
      const back = await t.store.getTask(id)
      expect((back?.payload as { children: unknown[] }).children).toHaveLength(1)
      expect((await t.inbox.runInbox())[0]).toMatchObject({ taskId: id, outcome: 'done' })
    })
  })

  describe('被擋也有出路', () => {
    it('沒登記的動作 → 缺工具；不屬於授權種類的 L1 → 派給做得到的同事；L0 但不屬於授權種類也不問老闆、請技術長補', async () => {
      const t = await team(await make(), {})
      const r = await t.inbox.loadTask((await t.task('ops', 'x')).id)
      const ctx = t.inbox.makeCtx(t.core.getRole('ops')!, r!)
      expect((await ctx.runAct('ghost_tool', {})).kind).toBe('blocked_cto')
      t.core.getRole('ops')!.tools.cleanup = 'L1'
      const out = await ctx.runAct('cleanup', {}, '清一下')
      expect(out).toMatchObject({ kind: 'waiting_child', to: 'fixer' })
      expect((await ctx.runAct('boss_only', { a: 1 })).kind).toBe('blocked_cto')
      expect(await t.store.listPendingApprovals(new Date().toISOString())).toEqual([])
    })

    it('連續失敗 3 次交營運長；逾期也交營運長', async () => {
      let t0 = Date.now()
      const t = await team(await make(), { chore: { plan: 'act', action: 'tidy', input: {} } }, { now: () => new Date(t0) })
      t.ran.tidy.mockRejectedValue(new Error('資料庫忙'))
      const { id } = await t.task('ops', 'chore')
      for (let i = 0; i < 3; i++) await t.inbox.runInbox()
      expect(await t.store.getTask(id)).toMatchObject({ assignee: 'coo', status: 'todo' })
      expect(((await t.store.getTask(id))?.payload as { takeover: { reason: string } }).takeover.reason).toBe('failed')
      const late = await t.task('ops', 'later')
      t0 += 25 * 3600_000
      const sw = await t.inbox.sweep()
      expect(sw.overdueToCoo).toContain(late.id)
    })

    it('巡查：決定人清單看不到的待確認（沒有白話三段）收掉改走團隊', async () => {
      const t = await team(await make(), {})
      const { id } = await t.task('ops', 'x')
      await t.store.updateTask(id, { status: 'awaiting_approval' })
      await t.store.insertApproval({ task_id: id, agent_id: 'ops', action: 'tidy', summary: '整理', input: {}, expires_at: new Date(Date.now() + 3600_000).toISOString() })
      const rep = await t.inbox.sweepApprovals()
      expect(rep.rerouted).toHaveLength(1)
      expect(t.ran.tidy).toHaveBeenCalled()
      expect((await t.store.getTask(id))?.status).toBe('done')
    })
  })

  describe('要老闆處理（沒有後續動作的「請老闆決定」）', () => {
    it('營運長也做不完 → 任務結束成 failed（needs_owner）＋老闆通報，不當做完；巡查不再轉一圈', async () => {
      const h = await make()
      const raised: { kind: string; key: string; title: string }[] = []
      const t = await team(h, { chore: { plan: 'act', action: 'tidy', input: {} } }, { alerts: { raise: async (i) => { raised.push(i) } } })
      t.ran.tidy.mockRejectedValue(new Error('資料庫忙'))
      const { id } = await t.task('coo', 'chore', '月底對帳')
      for (let i = 0; i < 3; i++) await t.inbox.runInbox()
      const row = await t.store.getTask(id)
      expect(row?.status).toBe('failed')
      expect(row?.result).toMatchObject({ needs_owner: true })
      expect(raised).toEqual([expect.objectContaining({ kind: 'task_needs_owner', key: `task_needs_owner:${id}` })])
      expect(raised[0].title).toContain('月底對帳')
      // 巡查：已經交老闆的 failed 不再送一次、也不改成 done
      const sw = await t.inbox.sweep()
      expect(sw.overdueToOwner).not.toContain(id)
      expect((await t.store.getTask(id))?.status).toBe('failed')
      expect(raised).toHaveLength(1)
    })

    it('escalate 沒有後續動作（reason other）→ needs_owner，不回 done；沒接通報也照樣結束成 failed', async () => {
      const t = await team(await make(), {})
      const { id } = await t.task('ops', 'x', '要老闆想辦法')
      const r = await t.inbox.loadTask(id)
      const ctx = t.inbox.makeCtx(t.core.getRole('ops')!, { ...r!, status: 'doing' })
      const out = await ctx.escalate('請老闆決定怎麼處理', 'other')
      expect(out.kind).toBe('needs_owner')
      await t.inbox.finalize({ ...r!, status: 'doing' }, out)
      expect(await t.store.getTask(id)).toMatchObject({ status: 'failed', result: { needs_owner: true } })
      expect(await t.store.listPendingApprovals(new Date().toISOString())).toEqual([])
    })

    it('巡查：同意了卻一直沒有執行紀錄的待確認 → 任務標 failed、通報老闆', async () => {
      let t0 = Date.now()
      const raised: string[] = []
      const t = await team(await make(), { pay_task: ownerPlan }, { now: () => new Date(t0), alerts: { raise: async (i) => { raised.push(i.key) } } })
      const { id } = await t.task('ops', 'pay_task')
      await t.inbox.runInbox()
      const [ap] = await t.store.listApprovalsByTask(id)
      await t.store.updateApprovalIfPending(ap.id, { status: 'approved', decided_by: 'owner_a', decided_at: new Date(t0).toISOString() })
      t0 += 20 * 60_000
      const sw = await t.inbox.sweep()
      expect(sw.approvalsReconciled).toEqual([ap.id])
      expect((await t.store.getTask(id))?.status).toBe('failed')
      expect(raised).toContain(`approval_unsettled:${ap.id}`)
      expect(t.ran.pay).not.toHaveBeenCalled()
    })

    it('營運長逾期 → 送老闆：needs_owner 記進 overdueToOwner、通報老闆', async () => {
      let t0 = Date.now()
      const raised: string[] = []
      const t = await team(await make(), {}, { now: () => new Date(t0), alerts: { raise: async (i) => { raised.push(i.key) } } })
      const { id } = await t.task('coo', 'later', '整理倉庫')
      t0 += 25 * 3600_000
      const sw = await t.inbox.sweep()
      expect(sw.overdueToOwner).toContain(id)
      expect(await t.store.getTask(id)).toMatchObject({ status: 'failed', result: { needs_owner: true } })
      expect(raised).toEqual([`task_needs_owner:${id}`])
    })
  })

  describe('規劃器與額度', () => {
    it('規劃器只看得到有說明、有登記、說明書有列的工具', async () => {
      const t = await team(await make(), { chore: { plan: 'act', action: 'secret_tool', input: {} } })
      t.core.getRole('ops')!.tools.secret_tool = 'L3' // 說明書有列，但沒有工具說明、也沒登記
      const { id } = await t.task('ops', 'chore')
      const out = await t.inbox.runInbox()
      expect(out[0].outcome).toBe('failed') // 兩次都挑了不能用的 → 失敗一次、下一場再試（連 3 次交營運長）
      expect(t.calls[0].system).toContain('tidy｜L3')
      expect(t.calls[0].system).not.toContain('secret_tool')
      expect(t.calls[0].system).not.toContain('boss_only｜')
      expect(t.calls.map((c) => c.tier)).toEqual(['fast', 'strong'])
      expect(t.calls.map((c) => c.difficulty)).toEqual(['standard', 'heavy']) // 判不出來當一般；第一次回答不能用就升一級
      // 共同規矩：任何產業都接（不准用不熟行業拒絕，不熟就研究同業、缺工具找技術長）
      expect(t.calls[0].system).toContain(ANY_INDUSTRY_RULE)
      expect(t.calls[0].system).toMatch(/不熟這個行業/)
      expect(t.calls[0].system).toMatch(/研究同業、找參考、提方案/)
      expect((await t.store.getTask(id))?.last_error).toMatch(/不能用的動作/)
      const p = inboxNs.parsePlan('{"plan":"act","action":"secret_tool"}', t.core.getRole('ops')!, ['tidy'], ['ops'], t.project.ownerTypes)
      expect(p.plan).toBeNull()
    })

    it('訂閱模式：算次數，到上限就不叫 AI、下一場再試（不送老闆）', async () => {
      const t = await team(await make(), { chore: { plan: 'act', action: 'tidy', input: {} } }, { guard: true })
      await t.task('ops', 'chore')
      await t.task('ops', 'chore')
      await t.task('ops', 'chore')
      const out = await t.inbox.runInbox()
      expect(out.map((x) => x.outcome)).toEqual(['done', 'done', 'retry'])
      expect(t.calls).toHaveLength(2)
      expect(await t.store.countAiCalls({ since: new Date(Date.now() - 3600_000).toISOString() })).toEqual({ calls: 2, usd: 0 })
      expect(await t.store.listPendingApprovals(new Date().toISOString())).toEqual([])
    })

    it('對外產出先過 checkOutput：第一次不過帶問題重寫，還不過就不發', async () => {
      const checker = { check: vi.fn(async (o: { text: string }) => (o.text.includes('還沒開放') ? { ok: false, problems: ['寫了還沒開放的功能'] } : { ok: true, problems: [] })) }
      const t = await team(await make(), {
        notice: (_n: number, user: string) => ({ plan: 'act', action: 'post_notice', input: { text: user.includes('沒通過檢查') ? '本週新增排行榜' : '下週開放還沒開放的功能' } }),
        bad: { plan: 'act', action: 'post_notice', input: { text: '還沒開放的功能上線' } },
      }, { checker })
      await t.task('ops', 'notice')
      expect((await t.inbox.runInbox())[0].outcome).toBe('done')
      expect(t.ran.post).toHaveBeenCalledTimes(1)
      const bad = await t.task('ops', 'bad')
      await t.inbox.runInbox()
      expect(t.ran.post).toHaveBeenCalledTimes(1)
      expect(((await t.store.getTask(bad.id))?.result as { summary: string }).summary).toMatch(/沒發出/)
    })
  })
})
