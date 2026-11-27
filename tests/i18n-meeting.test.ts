/**
 * 語言包：會議與 PM。專案 locale: 'en' → 主持人、會議室、PM 清單、PM 規劃提示都是英文；
 * 解析真人的話（決定詞、散會、第 N 件）不管專案語言，中英文都認。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  createInbox, createMeetingRooms, createOwnerMeeting, createCadence, registerInboxActions, registerPmTeam, INBOX_CAPS, INBOX_TOOLS,
  meeting as M, pm as P, type AgentRole,
} from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { baseRole, setup } from './helpers/setup'

describe('英文的話也聽得懂（不管專案語言）', () => {
  it('決定詞', () => {
    const k = (s: string) => M.parseDecisionIntent(s).kind
    for (const s of ['approve', 'Approved.', 'yes', 'OK', 'go ahead', 'Sure', 'no problem', "let's do it"]) expect(k(s), s).toBe('approve')
    for (const s of ['reject', 'no', 'Nope', 'I disagree', "don't do it", 'wait until next month']) expect(k(s), s).toBe('reject')
    for (const s of ["don't approve", 'do not reject', 'Sure, but only if we cap the cost']) expect(k(s), s).toBe('unsure')
    expect(M.parseDecisionIntent('revise: cut the budget in half')).toEqual({ kind: 'revise', reason: 'cut the budget in half' })
    for (const s of ['discuss more', "let's keep discussing", 'not ready yet']) expect(k(s), s).toBe('continue')
    for (const s of ['skip', 'next item']) expect(k(s), s).toBe('skip')
    for (const s of ['end meeting', 'End the meeting.', "let's wrap up", "that's all for today"]) expect(k(s), s).toBe('end')
    for (const s of ['give me a conclusion', 'What do you recommend?']) expect(k(s), s).toBe('conclude')
    expect(k("What's the revenue this month?")).toBe('none')
    expect(k('Can we approve this?')).toBe('unsure')
    // 中文照舊
    expect(k('這件同意')).toBe('approve')
    expect(k('散會')).toBe('end')
    for (const s of ['yes', 'Yes, approve', 'confirm', "that's right", '確定']) expect(M.isConfirmYes(s), s).toBe(true)
    expect(M.isConfirmYes('no')).toBe(false)
    expect(M.wantsContinue('continue the last discussion')).toBe(true)
    expect(M.wantsContinue('resume the previous meeting')).toBe(true)
    expect(M.wantsContinue('what is our revenue')).toBe(false)
    expect(M.sensitiveTextType('refund the customer')).toBe('customer_rights')
    expect(M.sensitiveTextType('delete old orders')).toBe('delete')
    expect(M.sensitiveTextType('write the blog post')).toBeNull()
  })

  it('第 N 件', () => {
    expect(P.parsePendingRef('item 2 approve')).toEqual({ n: 2, rest: 'approve' })
    expect(P.parsePendingRef('Item two: reject')).toEqual({ n: 2, rest: 'reject' })
    expect(P.parsePendingRef('#3 no')).toEqual({ n: 3, rest: 'no' })
    expect(P.parsePendingRef('no. 1 approve')).toEqual({ n: 1, rest: 'approve' })
    expect(P.parsePendingRef('the second one approve')).toEqual({ n: 2, rest: 'approve' })
    expect(P.parsePendingRef('that one approve')).toEqual({ n: 1, rest: 'approve' })
    expect(P.parsePendingRef('that one was odd')).toBeNull()
    expect(P.parsePendingRef('第 2 件不用')).toEqual({ n: 2, rest: '不用' })
  })
})

describe('英文的字（純函式）', () => {
  const item: M.AgendaItem = { decision_id: 'd', title: 'Pay supplier', why: 'Stock is low', effect: 'Pays 800', scope: 'This order', type: 'spend', staff: [], status: 'approved', result: 'Done' }
  it('會議', () => {
    expect(M.introText(item, 0, 2, 'en')).toBe('Item 1/2: Pay supplier\nWhy: Stock is low\nIf approved: Pays 800\nScope: This order')
    expect(M.conclusionText({ recommend: 'approve', reason: 'cheap', risk: 'late delivery' }, 'en')).toBe('Recommend: approve: cheap\nBefore approving, note: late delivery\nApprove, reject, or discuss more?')
    expect(M.conclusionText({ recommend: 'approve', reason: 'cheap', risk: '' })).toBe(`建議同意：cheap\n${M.ASK_DECISION}`)
    expect(M.summaryText([item], 'en')).toBe('Meeting ended.\nApproved and done (1): Pay supplier (Done)')
    expect(M.parseConclusion('oops', 'en').reason).toMatch(/could not give a recommendation/)
    expect(M.roomsBusyText('en')).toMatch(/^Both meeting rooms are in use/)
    expect(M.meetingLabel('standup', 'en')).toBe('Daily standup')
    expect(M.itemStatusLabel('revise', 'en')).toBe('Revise and resubmit')
    const w: M.WrapUp = { decision: 'Ship the small version', items: [{ to: 'cto', title: 'Build v1', detail: '', dueHours: 72, ownerType: null }], pending: 'pricing', ideas: [] }
    expect(M.draftText(w, (id) => id.toUpperCase(), 'en')).toBe([
      'The owner left, so this is not confirmed yet (no action items assigned):', 'Draft conclusion: Ship the small version',
      '1. CTO: Build v1 (suggested within 3 days)', 'To continue: pricing',
      'Say "do it" to assign these; say what to change if needed; say "continue the last discussion" to open another meeting.',
    ].join('\n'))
    expect(M.wrapUpText(w, [{ item: w.items[0], result: 'Assigned, due in 3 days' }], (id) => id, { idle: true, locale: 'en' })).toMatch(/^Nobody was in the room.*\nConclusion: Ship the small version\n- cto: Build v1 \(Assigned, due in 3 days\)\nTo continue: pricing$/)
    const prompt = M.wrapPrompt({ project: 'Bakery', hostName: 'COO', kind: 'discussion', topic: 'pricing', members: [{ id: 'cto', name: 'CTO' }], ownerTypes: ['spend'], locale: 'en' })
    expect(prompt).toMatch(/Reply with a single JSON object/)
    expect(prompt).toMatch(/Answer in English/)
    expect(prompt).toContain('"action_items"')
    expect(prompt).toContain('cto=CTO')
  })
  it('PM', () => {
    expect(P.pendingHeadline([{ n: 1, kind: 'decision', ref: 'x', title: 't', text: '' }, { n: 2, kind: 'ask', ref: 'y', title: 'u', text: '' }], 'en'))
      .toBe('You have 2 items waiting for your reply (1 of them approval). Just reply "item N approve / no / reject".')
    const r = P.parseReview('{"summary":"Half hit","items":[{"title":"Home page","verdict":"hit"}],"next_actions":["Do one more"]}', { line: 'dev', period: 'v1', date: '2026-12-03' }, ['Home page', 'Reports'], '', undefined, 'en')
    expect(r?.items[1].actual).toBe('No data')
    expect(P.reviewContext([r!], 2, 'en')).toMatch(/^Review of the previous period:\nv1: Half hit\nHit 1, partial 0, missed 0, unclear 1\nWorked: Home page\nAdjust next period: Do one more\nRules: /)
    expect(P.checkPlan({ line: 'dev', period: 'p', date: '2026-12-03', level: 'full', rules: 1, theme: 'x', data_summary: '', goals: [], items: [{ title: 'Thing', why: '', owner: '', size: 'S', detail: '', expected: '', spend: 0, touches_customers: false }], ideas: [], prd_updates: [] }, P.defaultPlanChecks('en')))
      .toEqual(['A full plan needs at least 1 original idea', '"Thing" has no expected result'])
    const issues = P.findPmTeamIssues({ lines: [{ agentId: 'dev_pm', label: 'Dev', expected: [{ period: 'a', level: 'full' }], plans: [], dueReviews: ['v1'] }], releaseDates: [], locale: 'en' })
    expect(issues.map((i) => i.text)).toEqual(['Dev: 1 of the next 1 periods are not fully planned: a (needs full plan). Please fill them in', 'Dev: end-of-period review overdue for v1. Please run the review and use the result in the next period'])
    expect(() => createCadence({ anchor: 'bad', timezone: 'UTC', locale: 'en' })).toThrow(/release anchor must be YYYY-MM-DD/)
  })
})

describe('專案 locale: en', () => {
  it('待確認會議：主持人講英文；英文、中文的決定都聽得懂', async () => {
    const s = await setup({ locale: 'en', actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } })
    const run = vi.fn(async (i: unknown) => i)
    s.core.registerAction('pay', { ownerType: null, run })
    for (const n of [1, 2]) expect((await s.core.act('ops', 'pay', { n }, { summary: `pay supplier ${n}` })).status).toBe('awaiting_approval')
    const meet = createOwnerMeeting({ core: s.core })
    const { meeting } = await meet.open('owner_a')
    const st0 = await meet.state(meeting.id)
    expect(st0.messages[0].text).toMatch(/^Meeting started: 2 approvals to discuss/)
    expect(st0.messages[1].text).toMatch(/^Item 1\/2: /)
    expect(meeting.topic).toBe('Approvals')
    const q = await meet.say(meeting.id, 'owner_a', 'Which supplier is this?')
    expect(q.at(-1)?.text).toMatch(/^Got it, noted\. Any other questions about/)
    const a = await meet.say(meeting.id, 'owner_a', 'approve')
    expect(a.some((x) => x.kind === 'decision' && x.text.startsWith('Approved: '))).toBe(true)
    expect(a.some((x) => x.kind === 'intro' && x.text.startsWith('Item 2/2: '))).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
    // 沒有 AI、拿不準：英文請他講清楚
    const u = await meet.say(meeting.id, 'owner_a', "don't approve")
    expect(u.at(-1)?.text).toBe('I am not sure what you mean. Approve, reject, or discuss more?')
    const end = await meet.say(meeting.id, 'owner_a', '駁回')
    expect(end.at(-1)?.kind).toBe('summary')
    expect(end.at(-1)?.text).toMatch(/^Meeting ended\.\nApproved and done \(1\): .*\nRejected \(1\): /)
  })

  it('討論會議：開場、散會整理、派出去的任務標題都是英文；「end meeting」就散會', async () => {
    const WRAP = '{"decision":"Ship the small version","action_items":[{"to":"cto","title":"Build v1","due_days":3}],"pending":""}'
    const systems: string[] = []
    const runner: AiRunner = async (req) => { systems.push(req.system); return { text: req.purpose === 'team:meeting:wrapup' ? WRAP : 'Sounds fine.', via: 'subscription' } }
    const s = await setup({ locale: 'en' })
    s.core.defineRole({ ...s.role, id: 'cto', title: 'CTO', flagKey: 'agent_cto' }); await s.h.setFlag('agent_cto', true)
    const rooms = createMeetingRooms({ core: s.core, runner })
    const o = await rooms.openDiscussion({ by: 'owner_a', staff: ['cto'], topic: 'Membership tiers' })
    if (!o.ok) throw new Error('should open')
    const out = await rooms.say(o.id, 'owner_a', 'end meeting')
    const sum = out.find((x) => x.kind === 'summary')
    expect(sum?.text).toBe('Conclusion: Ship the small version\n- CTO: Build v1 (Assigned, due in 3 days)')
    const tasks = await s.store.listTasks({ type: 'meeting_action', limit: 5 })
    expect(tasks.map((x) => x.title)).toEqual(['Discussion meeting action: Build v1'])
    expect(systems.some((x) => /in English/.test(x) && x.includes('"Discussion meeting" (Membership tiers)'))).toBe(true)
    const msgs = (await s.store.listMeetingMessages(o.id)).map((x) => x.text)
    expect(msgs[0]).toMatch(/^owner_a opened a discussion meeting: Membership tiers\. Host: /)
  })

  it('PM 清單：「You have N items」；回「item 1 approve」就同意', async () => {
    const s = await setup({ locale: 'en', actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } })
    s.core.registerAction('pay', { ownerType: null, run: async (i) => i })
    expect((await s.core.act('ops', 'pay', { n: 1 }, { summary: 'pay supplier' })).status).toBe('awaiting_approval')
    const pend = P.createPmPending({ core: s.core })
    expect(await pend.headline('owner_a')).toBe('You have 1 item waiting for your reply (1 of them approval). Just reply "item N approve / no / reject".')
    expect((await pend.resolve('item 5 approve', { username: 'owner_a' }) as { reply: string }).reply).toBe('There is no item 5; the last list had 1 item.')
    const r = await pend.resolve('item 1 approve', { username: 'owner_a' })
    expect((r as { reply: string }).reply).toMatch(/^OK, ".+" approved\./)
    expect(await pend.list('owner_a')).toHaveLength(0)
  })

  it('PM 規劃：提示是英文（英文共同規矩、叫 AI 用英文回）；範圍是英文的', async () => {
    const NOW = Date.parse('2026-11-12T02:00:00Z')
    const s = await setup({ locale: 'en', currency: 'USD' }, {}, { now: () => new Date(NOW) })
    const role = (id: string, tools: AgentRole['tools']) => baseRole({ id, title: id, flagKey: `agent_${id}`, tools: { ...INBOX_TOOLS, ...tools }, dailyCaps: { ...INBOX_CAPS } })
    for (const [id, tools] of [['pm', P.PM_TOOLS.pm], ['dev_pm', P.PM_TOOLS.dev_pm], ['ops_pm', P.PM_TOOLS.ops_pm], ['cto', {}], ['coo', {}]] as const) {
      s.core.defineRole(role(id, tools)); await s.h.ensureRoleRows([id]); await s.h.setFlag(`agent_${id}`, true)
    }
    const prompts: { system: string; user: string }[] = []
    const runner: AiRunner = async (req) => {
      prompts.push(req)
      return { text: JSON.stringify({ theme: 'Retention', goals: ['bring buyers back'], items: [{ title: 'Loyalty points', why: 'repeat buys', owner: 'Storefront', size: 'M', detail: 'Add points on every order', expected: '+10% repeat' }], ideas: [{ title: 'Birthday coupon', why: 'fun', expected: 'more visits' }] }), via: 'subscription' }
    }
    const inbox = createInbox({ core: s.core, runner, now: () => new Date(NOW) })
    registerInboxActions(s.core, inbox)
    const team = registerPmTeam({ inbox, runner, cadence: createCadence({ anchor: '2026-12-03', timezone: 'UTC' }), now: () => new Date(NOW) })
    const plan = await team.planLine('dev', { period: 'v2026.12.17', date: '2026-12-17', level: 'full' }, 'task-1')
    expect(plan.items[0].owner).toBe('Storefront')
    expect(prompts[0].system).toMatch(/^You are the dev PM for "示範專案"\. Write the full requirements for period v2026\.12\.17/)
    expect(prompts[0].system).toMatch(/five owner-authority kinds/)
    expect(prompts[0].system).toMatch(/owner is the area: Storefront \/ Admin/)
    expect(prompts[0].system).toMatch(/Write in English/)
    expect(prompts[0].user).toMatch(/^PRD: \(none yet/)
    expect(await team.ensureDailyTasks()).toHaveLength(3)
    expect((await s.store.listTasks({ type: 'dev_daily_review', limit: 1 }))[0].title).toBe('Daily: fill the next 4 dev periods, assign work, run reviews')
  })
})
