/**
 * K2-3：PM 框架。假專案的開發 PM 讀 PRD 骨架排出 4 期、資深產品經理抓得到「少於 4 期」並派 pm_adjust、內容規則、規則升版重寫。
 * AI 一律是假的 runner。記憶體版與 Postgres 版跑同一份。
 */
import { describe, expect, it } from 'vitest'
import { createInbox, INBOX_CAPS, INBOX_TOOLS, registerInboxActions, registerPmTeam, createCadence, weekHorizon, pm as P, type AgentRole } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore, type Harness } from './helpers/harness'
import { baseRole, setup } from './helpers/setup'

const NOW = Date.parse('2026-11-12T02:00:00Z') // 台北 11/12 週四 10:00
const TZ = 'Asia/Taipei'
const cadence = createCadence({ anchor: '2026-12-03', days: 14, releaseHour: 4, timezone: TZ })

const role = (id: string, tools: AgentRole['tools']) => baseRole({ id, title: id, flagKey: `agent_${id}`, tools: { ...INBOX_TOOLS, ...tools }, dailyCaps: { ...INBOX_CAPS } })

function planJson(period: string, o: { ideas?: boolean; spendFirst?: boolean } = {}) {
  return JSON.stringify({
    theme: `主題 ${period}`,
    goals: ['讓新客第一週回來'],
    items: [
      { title: `首頁改版 ${period}`, why: '新客看不懂', owner: '前台', size: 'M', detail: '首頁第一屏改成三步驟說明與一個主要按鈕', expected: '首頁跳出率降一成', spend: o.spendFirst ? 3000 : 0 },
      { title: `後台報表 ${period}`, why: '老闆要看週數字', owner: '後台', size: 'S', detail: '加一張每週新客與回訪的報表', expected: '每週省兩小時整理' },
    ],
    ideas: o.ideas === false ? [] : [{ title: `點子 ${period}`, why: '同業都有', expected: '多一成回訪' }],
    prd_updates: ['功能'],
  })
}

async function pmTeam(h: Harness, o: { runner?: AiRunner; planChecks?: Parameters<typeof registerPmTeam>[0]['planChecks'] } = {}) {
  const base = await setup({ currency: 'TWD' }, {}, { harness: h, now: () => new Date(NOW) })
  const { core } = base
  core.defineRole(role('pm', P.PM_TOOLS.pm))
  core.defineRole(role('dev_pm', P.PM_TOOLS.dev_pm))
  core.defineRole(role('ops_pm', P.PM_TOOLS.ops_pm))
  core.defineRole(role('cto', {}))
  core.defineRole(role('coo', { reassign_task: 'L3' }))
  core.defineRole(role('marketer', {}))
  await h.ensureRoleRows(['pm', 'dev_pm', 'ops_pm', 'cto', 'coo', 'marketer'])
  for (const id of ['pm', 'dev_pm', 'ops_pm', 'cto', 'coo', 'marketer']) await h.setFlag(`agent_${id}`, true)
  const prompts: { purpose: string; user: string; system: string }[] = []
  const runner: AiRunner = o.runner ?? (async (req) => {
    prompts.push({ purpose: req.purpose, user: req.user, system: req.system })
    const period = req.system.match(/要寫 (\S+)（/)?.[1] ?? 'x'
    if (req.purpose.startsWith('team:pm:ops_pm')) {
      return { text: JSON.stringify({ theme: `週 ${period}`, goals: ['回訪'], items: [{ title: `社群活動 ${period}`, why: '拉回訪', owner: 'marketer', size: 'S', detail: '發三篇貼文並回覆留言', expected: '回訪多一成' }], ideas: [{ title: '點子一個', why: '試試', expected: '多一點' }] }) }
    }
    return { text: planJson(period, { spendFirst: period === 'v2026.12.17' }) }
  })
  const inbox = createInbox({ core, runner, now: () => new Date(NOW) })
  registerInboxActions(core, inbox)
  const team = registerPmTeam({
    inbox, runner, cadence, prdPath: 'templates/docs/spec/prd.html', existing: { dev: 'templates/docs/pm/dev-existing.md' },
    opsAssignees: ['marketer'], buildStart: '2026-11-28', planChecks: o.planChecks, now: () => new Date(NOW),
  })
  return { ...base, inbox, team, prompts }
}

describe('PM 純函式', () => {
  it('版更節奏：最近一個還沒到的版更日之後的 4 期，前 2 期完整', () => {
    const hz = cadence.horizon(NOW)
    expect(hz.map((s) => `${s.period}:${s.level}`)).toEqual(['v2026.12.17:full', 'v2026.12.31:full', 'v2027.01.14:rough', 'v2027.01.28:rough'])
    expect(cadence.upcoming(NOW)).toEqual({ period: 'v2026.12.03', date: '2026-12-03' })
    // 版更日 04:00 台北＝前一天 20:00 UTC
    expect(new Date(cadence.releaseAt('2026-12-03')).toISOString()).toBe('2026-12-02T20:00:00.000Z')
    expect(cadence.horizon(Date.parse('2026-12-02T21:00:00Z'))[0].period).toBe('v2026.12.31')
  })
  it('營運線：本週起或從上線那週起的 4 週（週一）', () => {
    expect(weekHorizon({ timezone: TZ, now: NOW }).map((s) => s.period)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'])
    expect(weekHorizon({ timezone: TZ, now: NOW, startDate: '2026-12-03' })[0].period).toBe('2026-11-30')
  })
  it('needsPlanning：沒有、規則舊了、要完整但是粗的', () => {
    expect(P.needsPlanning(null, { level: 'full' })).toBe('missing')
    expect(P.needsPlanning({ rules: 0, level: 'full' }, { level: 'full' }, 1)).toBe('stale')
    expect(P.needsPlanning({ rules: 1, level: 'rough' }, { level: 'full' }, 1)).toBe('refine')
    expect(P.needsPlanning({ rules: 1, level: 'rough' }, { level: 'rough' }, 1)).toBeNull()
  })
  it('findPmTeamIssues：少於 4 期、該回顧沒回顧、內容不對、營運大活動跟版更同一週', () => {
    const issues = P.findPmTeamIssues({
      lines: [
        { agentId: 'dev_pm', label: '開發', expected: [{ period: 'a', level: 'full' }, { period: 'b', level: 'rough' }], plans: [{ period: 'a', date: '2026-12-17', level: 'full', items: [], rules: 1 }], dueReviews: ['v1'] },
        { agentId: 'ops_pm', label: '營運', expected: [], plans: [{ period: '2026-11-30', date: '2026-11-30', level: 'full', rules: 1, items: [{ title: '大促', why: '', owner: 'm', size: 'S', detail: '', expected: '', spend: 100, touches_customers: false }] }], dueReviews: [], isOps: true },
      ],
      releaseDates: ['2026-12-03'],
      contentProblems: { dev_pm: ['沒有原創點子'] },
    })
    expect(issues.map((i) => `${i.pm}:${i.kind}`)).toEqual(['dev_pm:missing', 'dev_pm:review', 'dev_pm:content', 'ops_pm:clash'])
  })
  it('回顧：到期判斷、解析、帶進下一期的上下文', () => {
    const plans = [{ period: 'v2026.12.03', date: '2026-12-03', level: 'full' as const, items: [{}] as never[] }]
    expect(P.duePeriods('release', plans, new Set(), Date.parse('2026-12-05T00:00:00Z'), 2, cadence.releaseAt)).toEqual([])
    expect(P.duePeriods('release', plans, new Set(), Date.parse('2026-12-06T00:00:00Z'), 2, cadence.releaseAt).map((p) => p.period)).toEqual(['v2026.12.03'])
    const r = P.parseReview('{"summary":"達標一半","items":[{"title":"首頁改版","verdict":"hit"}],"next_actions":["多做一件"]}', { line: 'dev', period: 'v1', date: '2026-12-03' }, ['首頁改版', '報表'], '')
    expect(r?.items.map((i) => i.verdict)).toEqual(['hit', 'unknown'])
    expect(P.reviewContext([r!])).toMatch(/下一期要調整：多做一件/)
  })
})

forEachStore((make) => {
  describe('開發 PM 與資深產品經理', () => {
    it('開發 PM 讀 PRD 骨架排出 4 期；完整的兩期派技術長、花錢的那件送決定人（只送一次）', async () => {
      const t = await pmTeam(await make())
      const { id } = await t.core.createTask({ createdBy: 'pm', assignee: 'dev_pm', type: 'dev_daily_review', title: '每日' })
      const out = await t.inbox.runInbox({ taskIds: [id] })
      expect(out[0].outcome).toBe('awaiting') // 12/17 那期有一件要花錢
      const plans = await t.team.plansOf('dev_pm')
      expect(plans.map((p) => `${p.period}:${p.level}`).sort()).toEqual(['v2026.12.17:full', 'v2026.12.31:full', 'v2027.01.14:rough', 'v2027.01.28:rough'])
      expect(t.prompts[0].user).toContain('產品需求（PRD）')
      expect(t.prompts[0].user).toContain('已經有、不要再當新功能做')
      expect(t.prompts[0].system).toContain('任何產業都接')
      const reqs = await t.store.listTasks({ type: 'dev_request' })
      expect(reqs.map((r) => r.title).sort()).toEqual(['【v2026.12.17】後台報表 v2026.12.17', '【v2026.12.31】後台報表 v2026.12.31', '【v2026.12.31】首頁改版 v2026.12.31'])
      expect(reqs.every((r) => r.assignee === 'cto' && (r.payload as { start_after?: string }).start_after === '2026-11-28')).toBe(true)
      const pending = await t.store.listPendingApprovals(new Date(NOW).toISOString())
      expect(pending).toHaveLength(1)
      expect((pending[0].input as { decision: { type: string } }).decision.type).toBe('spend')
      // 再跑一次：不重派、不重送
      const again = await t.core.createTask({ createdBy: 'pm', assignee: 'dev_pm', type: 'dev_daily_review', title: '每日' })
      await t.inbox.runInbox({ taskIds: [again.id] })
      expect((await t.store.listTasks({ type: 'dev_request' })).length).toBe(3)
      expect(await t.store.listPendingApprovals(new Date(NOW).toISOString())).toHaveLength(1)
      // 同意那件＝照原本派技術長
      await t.core.approve(pending[0].id, { by: 'owner_a' })
      expect((await t.store.listTasks({ type: 'dev_request' })).length).toBe(4)
    })

    it('花錢的那件送決定人被擋（要重試）：不記成送過，下一場會再送', async () => {
      const t = await pmTeam(await make())
      const dev = t.core.getRole('dev_pm')!
      dev.dailyCaps.escalate_to_owner = 0 // 今天送不出去
      const { id } = await t.core.createTask({ createdBy: 'pm', assignee: 'dev_pm', type: 'dev_daily_review', title: '每日' })
      await t.inbox.runInbox({ taskIds: [id] })
      expect(await t.store.listPendingApprovals(new Date(NOW).toISOString())).toHaveLength(0)
      expect(await t.store.listSettings('dev_pm', 'proposed:')).toEqual([])
      dev.dailyCaps.escalate_to_owner = 5
      const again = await t.core.createTask({ createdBy: 'pm', assignee: 'dev_pm', type: 'dev_daily_review', title: '每日' })
      await t.inbox.runInbox({ taskIds: [again.id] })
      expect(await t.store.listPendingApprovals(new Date(NOW).toISOString())).toHaveLength(1)
      expect(await t.store.listSettings('dev_pm', 'proposed:')).toHaveLength(1)
    })

    it('資深產品經理抓得到「少於 4 期」、派 pm_adjust；那位 PM 收到就補滿', async () => {
      const t = await pmTeam(await make())
      const made = await t.team.ensureDailyTasks()
      expect(made).toHaveLength(3)
      expect(await t.team.ensureDailyTasks()).toEqual([]) // 同一天不重開
      const pmTask = (await t.store.listTasks({ type: 'pm_daily_followup' }))[0]
      await t.inbox.runInbox({ taskIds: [pmTask.id] })
      const adj = await t.store.listTasks({ type: 'pm_adjust' })
      expect(adj.map((a) => a.assignee).sort()).toEqual(['dev_pm', 'ops_pm'])
      expect(adj.find((a) => a.assignee === 'dev_pm')?.title).toMatch(/4 期還有 4 期沒排滿/)
      // 開發 PM 收到 pm_adjust → 補滿
      await t.inbox.runInbox({ taskIds: adj.map((a) => a.id) })
      expect((await t.team.plansOf('dev_pm')).length).toBe(4)
      expect((await t.team.plansOf('ops_pm')).length).toBe(4)
      expect((await t.store.listTasks({ type: 'ops_action' })).every((x) => x.assignee === 'marketer')).toBe(true)
      // 再查一次：沒問題了
      const r = await t.core.act('pm', 'review_pm_team', {})
      expect(r.status === 'done' && (r.result as { issues: unknown[] }).issues).toEqual([])
    })

    it('內容規則沒過：帶問題重寫一次；規則升版：還沒開工的重寫', async () => {
      const h = await make()
      const seen: string[] = []
      let n = 0
      const runner: AiRunner = async (req) => {
        seen.push(req.user)
        const period = req.system.match(/要寫 (\S+)（/)?.[1] ?? 'x'
        n++
        return { text: planJson(period, { ideas: n !== 1 }) } // 第一次沒有原創點子
      }
      const t = await pmTeam(h, { runner, planChecks: { dev: [(p) => (p.items.some((i) => i.owner === '前台') ? [] : ['每期至少一件前台的事'])] } })
      const r = await t.core.act('dev_pm', 'plan_dev_roadmap', { period: 'v2026.12.17', date: '2026-12-17', level: 'full' })
      expect(r.status).toBe('done')
      expect(seen[1]).toMatch(/沒過內容規則：完整規劃至少要有 1 個原創點子/)
      // 規則舊了的那期會被重寫
      await t.store.setSetting('dev_pm', 'plan:v2026.12.31', { ...(JSON.parse(planJson('v2026.12.31')) as object), line: 'dev', period: 'v2026.12.31', date: '2026-12-31', level: 'full', rules: 0, data_summary: '', prd_updates: [] })
      const before = n
      const { id } = await t.core.createTask({ createdBy: 'pm', assignee: 'dev_pm', type: 'dev_daily_review', title: '每日' })
      await t.inbox.runInbox({ taskIds: [id] })
      expect(n - before).toBe(3) // 12/31 重寫＋兩期粗規劃
      expect(((await t.store.getSetting('dev_pm', 'plan:v2026.12.31'))?.value as { rules: number }).rules).toBe(P.PM_PLAN_RULES)
    })
  })
})
