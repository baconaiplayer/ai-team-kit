/** 語言包：收件匣（規劃器提示、處理器的字、送老闆的字、工具說明）與員工記憶（記憶、決定紀錄、產出檢查）在 locale: en 時是英文 */
import { describe, expect, it } from 'vitest'
import { createInbox, createOutputChecker, createTeamMemory, INBOX_CAPS, INBOX_TOOLS, registerInboxActions, scrubPii, safeSummary, memory as Mem, inbox as Inb } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { baseRole, setup } from './helpers/setup'

const CJK = /[一-鿿]/

function fakeRunner(script: Record<string, unknown>) {
  const calls: { system: string; user: string }[] = []
  const runner: AiRunner = async (req) => {
    calls.push({ system: req.system, user: req.user })
    const type = req.user.match(/Task type: (\S+)/)?.[1] ?? ''
    const v = script[type]
    return { text: typeof v === 'string' ? v : JSON.stringify(v ?? { plan: 'nothing' }), model: req.tier, via: 'subscription' }
  }
  return { runner, calls }
}

async function enTeam(script: Record<string, unknown>) {
  const s = await setup({ locale: 'en', name: 'Bakery' }, { title: 'Ops', duties: ['daily operations'], kpis: ['on time'], tools: { ...INBOX_TOOLS, tidy: 'L3', needs_boss: 'L3' }, dailyCaps: { ...INBOX_CAPS } })
  s.core.defineRole(baseRole({ id: 'coo', title: 'COO', duties: ['take over late tasks'], flagKey: 'agent_coo', tools: { ...INBOX_TOOLS, reassign_task: 'L3' }, dailyCaps: { ...INBOX_CAPS } }))
  s.core.defineRole(baseRole({ id: 'cto', title: 'CTO', duties: ['build tools'], flagKey: 'agent_cto', tools: { ...INBOX_TOOLS }, dailyCaps: { ...INBOX_CAPS } }))
  await s.h.setFlag('agent_coo', true)
  await s.h.setFlag('agent_cto', true)
  s.core.registerAction('tidy', { ownerType: null, run: async () => ({ cleaned: 3 }) })
  s.core.registerAction('needs_boss', { ownerType: null, run: async () => { throw new Error('Needs owner: the bank only lets the owner sign this') } })
  const { runner, calls } = fakeRunner(script)
  const inbox = createInbox({ core: s.core, runner })
  registerInboxActions(s.core, inbox)
  inbox.registerToolSpec('tidy', { desc: 'Tidy up data', input: '{}' })
  inbox.registerToolSpec('needs_boss', { desc: 'Sign with the bank', input: '{}' })
  const task = (type: string, title = type) => s.core.createTask({ createdBy: 'owner', assignee: 'ops', type, title, payload: {} })
  return { ...s, inbox, calls, task }
}

describe('i18n：收件匣（en）', () => {
  it('規劃器的系統提示與任務內容是英文，叫模型用英文回', async () => {
    const t = await enTeam({ chore: { plan: 'act', action: 'tidy', input: {}, summary: 'Tidied up' } })
    await t.task('chore', 'Tidy the shelf data')
    const rep = await t.inbox.runInbox()
    expect(rep[0]).toMatchObject({ outcome: 'done', detail: 'Tidied up' })
    const { system, user } = t.calls[0]
    expect(system).toMatch(/^You are "Ops" \(ops\) on the "Bakery" AI team/)
    expect(system).toMatch(/five owner-authority kinds/)
    expect(system).toMatch(/Reply with exactly one JSON object/)
    expect(system).toMatch(/plain English/)
    expect(system).toMatch(/escalate_to_owner \| L1 \| Send to the decider/)
    expect(system).not.toMatch(CJK)
    expect(user).toMatch(/^Task type: chore\nAssigned by: owner\nTitle: Tidy the shelf data\nRelated to: \(none\)/)
  })

  it('回答不能用：錯誤與重試提示是英文', async () => {
    const t = await enTeam({ broken: 'no json here' })
    const { id } = await t.task('broken')
    const rep = await t.inbox.runInbox()
    expect(rep[0]).toMatchObject({ outcome: 'failed', detail: 'Could not make a plan: not JSON' })
    expect(t.calls[1].user).toMatch(/Your last answer could not be used: not JSON\. Please fix it\./)
    expect((await t.store.getTask(id))?.last_error).toBe('Could not make a plan: not JSON')
  })

  it('缺工具：派技術長的單與摘要是英文', async () => {
    const t = await enTeam({ gap_task: { plan: 'gap', tool: 'stock_report', need: 'list low stock items', kind: 'code' } })
    const { id } = await t.task('gap_task', 'Find low stock')
    const rep = await t.inbox.runInbox()
    expect(rep[0]).toMatchObject({ outcome: 'blocked_cto', detail: 'Missing tool "stock_report"; asked the CTO to build it' })
    const kids = await t.store.listTasks({ parentTaskId: id })
    expect(kids[0]).toMatchObject({ assignee: 'cto', type: 'build_tool', title: 'Build tool: stock_report (for Ops)' })
  })

  it('英文的「Needs owner:」也認得：團隊做不了 → 交老闆（英文）', async () => {
    const t = await enTeam({ sign: { plan: 'act', action: 'needs_boss', input: {}, summary: 'sign the loan papers' } })
    const { id } = await t.task('sign')
    const rep = await t.inbox.runInbox()
    expect(rep[0].outcome).toBe('needs_owner')
    expect(rep[0].detail).toBe('The team can\'t do this; the owner needs to handle it: Ops wants to do "sign the loan papers" but: the bank only lets the owner sign this')
    expect((await t.store.getTask(id))?.result).toMatchObject({ needs_owner: true })
  })

  it('工具說明、parsePlan、taskText 純函式照 locale', () => {
    expect(new Inb.ToolSpecs('en').get('delegate_task')?.desc).toMatch(/^Split the work/)
    expect(new Inb.ToolSpecs().get('delegate_task')?.desc).toMatch(/^拆小/)
    expect(() => new Inb.ToolSpecs('en').register('Bad-Name', { desc: 'x', input: '{}' })).toThrow(/lowercase letters/)
    expect(Inb.parsePlan('{"plan":"zzz"}', { id: 'ops', tools: {} }, [], [], [], 'en').error).toBe('unknown plan: zzz')
    expect(Inb.parsePlan('{"plan":"zzz"}', { id: 'ops', tools: {} }, [], [], []).error).toBe('不認得的 plan：zzz')
    expect(Inb.taskText({ type: 'x', title: 'T', created_by: null as unknown as string, ref_type: null, ref_id: null, payload: null }, 'en')).toBe('Task type: x\nAssigned by: ?\nTitle: T\nRelated to: (none)\nContent: (none)')
  })
})

describe('i18n：員工記憶與產出檢查（en）', () => {
  it('老闆駁回、改參數的記憶，規劃上下文的標題都是英文', async () => {
    const s = await setup({ locale: 'en' })
    const mem = createTeamMemory({ store: s.store, locale: 'en', decisions: () => [{ file: 'a.md', date: '2026-11-01', code: 'no-promise', rule: 'Never promise delivery dates', why: '', scope: 'project', appliesTo: [], priority: 9, supersededBy: null, check: null, body: '' }] })
    await mem.learnFromOwnerDecision({ agentId: 'ops', approvalId: 'a1', summary: 'pay supplier 800', action: 'pay', kind: 'rejected', note: 'too early' })
    await mem.learnFromOwnerDecision({ agentId: 'ops', approvalId: 'a2', summary: 'send weekly coupon', action: 'coupon', kind: 'modified', changedKeys: ['amount', 'day'] })
    const rows = await s.store.listMemories('ops')
    expect(rows.map((r) => r.text).sort()).toEqual([
      'The owner approved "send weekly coupon" but changed "amount, day"; next time propose it the way the owner changed it',
      'The owner rejected "pay supplier 800", reason: too early; think it through before proposing the same thing again',
    ])
    const ctx = await mem.contextFor(s.role, { type: 'pay', title: 'pay supplier', ref_type: null } as never)
    expect(ctx).toMatch(/^Rules set by the owner \(always follow\):\n- Never promise delivery dates\n\nThings you learned before:\n- \[Owner preference\] /)
  })

  it('不叫 AI 時的規則型心得、AI 心得的提示是英文', async () => {
    expect(Mem.ruleLessons({ type: 'x', title: 'Restock' }, ['handed'], { outcome: 'handed' }, 'en')[0].text).toMatch(/^"Restock" was not something I could finish alone/)
    const s = await setup({ locale: 'en' })
    let system = ''
    let user = ''
    const runner: AiRunner = async (req) => {
      system = req.system
      user = req.user
      return { text: '{"memories":[{"kind":"pitfall","text":"Check stock before promising a date","tags":["stock"]}]}' }
    }
    const mem = createTeamMemory({ store: s.store, runner, locale: 'en' })
    const n = await mem.learnFromTask!({ id: 't1', assignee: 'ops', type: 'restock', title: 'Restock flour', attempts: 1, last_error: null, escalations: [] } as never, { kind: 'blocked_cto', ctoTaskId: 'c', summary: 'asked for a tool' })
    expect(n).toBe(1)
    expect(system).toMatch(/Reply with JSON only, in English/)
    expect(system).not.toMatch(CJK)
    expect(user).toBe('Task type: restock\nTitle: Restock flour\nWhat happened: tools could not do it; asked the CTO for a tool\nResult: asked for a tool')
  })

  it('去個資的記號、省略句、檢查器的問題、決定紀錄格式錯都是英文', async () => {
    expect(scrubPii('mail me at a.b@example.com', { locale: 'en' }).text).toBe('mail me at [email]')
    expect(scrubPii('customer "Alice" called').text).toBe('customer [某人] called')
    expect(scrubPii('customer "Alice" called', { locale: 'en' }).text).toBe('customer [someone] called')
    expect(safeSummary('ping @shop.io now', undefined, { locale: 'en' })).toMatchObject({ text: '(contains personal data, omitted)', dropped: true })
    expect(safeSummary('ping @shop.io now').text).toBe('（內容含個資，已省略）')
    const checker = createOutputChecker({ locale: 'en', decisions: () => [{ file: 'a.md', date: '2026-11-01', code: 'no-promise', rule: 'No guarantees', why: '', scope: 'project', appliesTo: [], priority: 5, supersededBy: null, check: { forbid: ['guaranteed'], regex: [], kinds: [] }, body: '' }] })
    checker.register('broken', () => { throw new Error('boom') })
    expect((await checker.check({ text: 'guaranteed fresh', agentId: 'ops' })).problems).toEqual([
      'Uses the forbidden word "guaranteed" (decision no-promise: No guarantees)',
      'Checker "broken" failed: boom',
    ])
    expect(Mem.parseDecision('x.md', '---\nrule: ab\n---\n', 'en').error).toBe('x.md: rule must be at least 4 characters')
    expect(Mem.memoryKindLabel('pitfall', 'en')).toBe('Pitfall')
  })
})
