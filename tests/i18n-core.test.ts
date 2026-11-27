/** 語言包（核心）：專案 locale: 'en' → 待確認、決定、聊天、品質、CI、職責、KPI、通報都是英文；中英文回覆都認得 */
import { describe, expect, it, vi } from 'vitest'
import {
  alerts as A, coreDutyAreas, coreDutyJobs, coreKpis, createChatApprovals, createCiReporter, createDutyWatch, createOwnerAlerts, createTeamPerformance,
  defineProject, duty as Du, handleAiLocal, handleCiReport, INBOX_CAPS, INBOX_TOOLS, owner as O, parseChatReply, retryNote, validateRole,
} from '../packages/core'
import { baseRole, setup } from './helpers/setup'

describe('i18n core: English human replies are understood (any locale)', () => {
  it('approve / reject / revise / detail / help in English', () => {
    expect(parseChatReply('approve', '[Approval AB12CD] Ops wants to: pay')).toMatchObject({ kind: 'decide', action: 'approve', code: 'AB12CD' })
    expect(parseChatReply('yes AB12CD')).toMatchObject({ kind: 'decide', action: 'approve', code: 'AB12CD' })
    expect(parseChatReply('go ahead', '[Approval AB12CD] x')).toMatchObject({ kind: 'decide', action: 'approve', code: 'AB12CD' })
    expect(parseChatReply('reject AB12CD too expensive')).toMatchObject({ kind: 'decide', action: 'reject', code: 'AB12CD', note: 'too expensive' })
    expect(parseChatReply('nope', '[Approval AB12CD] x')).toMatchObject({ kind: 'decide', action: 'reject' })
    expect(parseChatReply('send back use the cheaper one', '[Approval AB12CD] x')).toMatchObject({ kind: 'decide', action: 'revise', note: 'use the cheaper one' })
    expect(parseChatReply('detail', '[Approval AB12CD] x')).toMatchObject({ kind: 'detail', code: 'AB12CD' })
    expect(parseChatReply('help')).toEqual({ kind: 'help' })
    expect(parseChatReply('nice weather today')).toEqual({ kind: 'unknown' })
    // 中文照舊
    expect(parseChatReply('同意', '[Approval AB12CD] x')).toMatchObject({ kind: 'decide', action: 'approve', code: 'AB12CD' })
  })
})

describe('i18n core: English project', () => {
  async function rig() {
    const run = vi.fn(async () => ({ ok: true }))
    const s = await setup({ locale: 'en', actionOwnerTypes: { pay: 'spend' } }, { title: 'Ops', tools: { pay: 'L1' } })
    s.core.registerAction('pay', { run, revert: async () => undefined })
    const ask = async () => {
      const r = await s.core.act('ops', 'pay', { amount: 800 }, { summary: 'pay supplier 800' })
      if (r.status !== 'awaiting_approval') throw new Error('should ask')
      return r
    }
    return { ...s, run, ask }
  }

  it('approval decision text, decide() messages and notices are English', async () => {
    const r = await rig()
    const a = await r.ask()
    const ap = await r.store.getApproval(a.approvalId)
    const dec = O.fromApprovalRow(r.core, ap!)
    expect(dec).toMatchObject({ title: 'Ops wants to: pay' })
    expect(dec!.effect).toMatch(/^Once approved, Ops runs "pay" once/)
    expect((await O.decide(r.core, a.approvalId, 'approve', '', 'nobody')).message).toBe('Only a decider can decide')
    expect((await O.decide(r.core, a.approvalId, 'revise', '', 'owner_a')).message).toBe('To send it back, say what needs to change')
    expect((await O.decide(r.core, a.approvalId, 'approve', '', 'owner_a')).message).toBe('Done')
    const b = await r.ask()
    expect(await O.decide(r.core, b.approvalId, 'reject', 'too much', 'owner_a')).toMatchObject({ message: 'Rejected; it will not run' })
    const notes: string[] = []
    const c = await r.ask()
    await r.core.reject(c.approvalId, { by: 'owner_a', reason: 'no', notify: (t) => { notes.push(t) } })
    expect(notes[0]).toMatch(/^\[Rejected [A-F0-9]{6}\] Ops: pay supplier 800 \(no\)$/)
    expect(await r.core.revert(999999, 'stranger')).toMatchObject({ detail: 'stranger is not a decider on this project' })
  })

  it('English plain-words check; revise message; owner type labels', () => {
    expect(O.isPlainText('Pay the supplier', 'en')).toBe(true)
    expect(O.isPlainText('pay_supplier', 'en')).toBe(false)
    expect(O.isPlainText('Pay the supplier')).toBe(false) // zh-TW 照舊要中文
    const v = O.validateDecisionMeta({ type: 'spend', title: 'x' }, undefined, 'en')
    expect(v).toMatchObject({ ok: false, missing: expect.arrayContaining(['what to do (title)', 'why (why)']) })
    expect(O.reviseMessage(['why (why)'], 'en')).toMatch(/^Sent back for a rewrite: .*"why \(why\)"/)
    expect(O.ownerTypeLabel('spend', 'en')).toBe('spending money')
    expect(O.ownerTypeLabel('spend')).toBe('花錢')
  })

  it('chat approvals reply in English and accept English words', async () => {
    const r = await rig()
    const chat = createChatApprovals({ core: r.core, bindings: { owner_a: { telegram: '111' } } })
    const msg = (userId: string, text: string, replyToText?: string) => ({ channel: 'telegram', userId, chatId: userId, text, replyToText })
    const a = await r.ask()
    const notice = r.notes.at(-1)!.text
    expect(notice).toMatch(/^\[Approval [A-F0-9]{6}\]/)
    expect(await chat.handle(msg('999', 'approve', notice))).toMatch(/not linked to a decider/)
    expect(await chat.handle(msg('111', 'approve'))).toMatch(/^Which one\?/)
    expect(await chat.handle(msg('111', 'help'))).toMatch(/^Reply to the approval message/)
    const detail = await chat.handle(msg('111', 'detail', notice))
    expect(detail).toMatch(/^\[Approval [A-F0-9]{6}\] Ops wants to: pay\nWhy: /)
    expect(detail).toMatch(/What will actually run: pay/)
    expect(await chat.handle(msg('111', 'approve', notice))).toMatch(/^\[Approved [A-F0-9]{6}\] Done$/)
    expect(r.run).toHaveBeenCalledTimes(1)
    expect(await chat.handle(msg('111', `yes ${a.shortCode}`))).toMatch(/was already handled/)
    // 中文回覆在英文專案也認得
    const b = await r.ask()
    expect(await chat.handle(msg('111', `駁回 ${b.shortCode} 太貴`))).toMatch(/^\[Rejected [A-F0-9]{6}\] Rejected; it will not run$/)
  })

  it('blocked details, errors and quality retry note are English', async () => {
    const s = await setup({ locale: 'en' }, { tools: { buy: 'L2' } })
    s.core.registerAction('buy', { costs: true, run: async () => 1 })
    expect(await s.core.act('ops', 'buy', {}, { summary: 'buy ads' })).toMatchObject({ status: 'blocked', reason: 'budget', detail: 'Actions that spend money need an estimated cost (estimatedCost, above 0)' })
    expect(() => s.core.registerAction('nope', { run: async () => 1 })).toThrow(/^registerAction\(nope\): declare ownerType/)
    expect(() => s.core.defineRole(baseRole({ id: 'Bad-Id' }))).toThrow(/^agent id may only use lowercase/)
    expect(() => validateRole(baseRole({ id: 'owner' }), 'en')).toThrow('agent id cannot be owner')
    expect(() => defineProject({ key: 'x', name: 'n', deciders: ['a'], locale: 'en' })).toThrow(/^project key may only use/)
    expect(retryNote(['price is wrong'], 'en')).toBe('Sent back: 1. price is wrong. Fix only the parts with problems; keep everything else as is.')
    const res = await handleAiLocal({ method: 'POST', headers: { 'x-cron-secret': 's' }, body: {} }, { store: s.store, secret: 's', locale: 'en' })
    expect(res.body).toEqual({ error: 'action is required' })
  })

  it('CI reporter titles are English', async () => {
    const { core, store, h } = await setup({ locale: 'en' })
    core.defineRole(baseRole({ id: 'qa_ops', title: 'QA', flagKey: 'agent_qa_ops', tools: { qa_test: 'L3', ...INBOX_TOOLS }, dailyCaps: { ...INBOX_CAPS } }))
    core.defineRole(baseRole({ id: 'cto', title: 'CTO', flagKey: 'agent_cto', tools: { dev_change: 'L3', ...INBOX_TOOLS }, dailyCaps: { ...INBOX_CAPS } }))
    await h.ensureRoleRows(['qa_ops', 'cto'])
    await h.setFlag('agent_qa_ops', true)
    await h.setFlag('agent_cto', true)
    const ci = createCiReporter({ core })
    const send = (body: Record<string, unknown>) => handleCiReport({ headers: { 'x-cron-secret': 'k' }, body }, { reporter: ci, secret: 'k' })
    expect((await send({ phase: 'x', run_id: 1, branch: 'main', sha: 'a', event: 'push' })).body).toEqual({ error: 'phase must be start or finish' })
    await send({ phase: 'finish', run_id: 1, branch: 'main', sha: 'aaaaaaa1', event: 'push', results: { unit: 'failure' }, failed_tests: ['login'] })
    expect((await store.listTasks({ type: 'ci_fix' }))[0]).toMatchObject({ title: 'Fix tests: production, 1 failed' })
    expect((await store.listTasks({ type: 'ci_run' }))[0]?.title).toBe('production tests (aaaaaaa)')
  })

  it('duty, KPI and alert defaults are English', async () => {
    let t = Date.now()
    const h = 3600_000
    const s = await setup({ locale: 'en' }, { id: 'sre', title: 'SRE', flagKey: 'agent_sre', tools: { backup: 'L3', ...INBOX_TOOLS } }, { now: () => new Date(t) })
    const w = createDutyWatch({ core: s.core, jobs: coreDutyJobs('en').filter((j) => j.key === 'backup'), areas: coreDutyAreas('en').filter((a) => a.id === 'operations'), now: () => new Date(t) })
    expect(w.jobs[0].label).toBe('Daily backup')
    await w.recordRun('backup', true, { files: 3 })
    await w.runDutyWatch()
    expect((await s.h.actions()).find((a) => a.agent_id === 'sre')?.summary).toBe('Backup done (3 files)')
    t += 30 * h
    const rep = await w.runDutyWatch()
    expect(rep.problems[0].detail).toMatch(/^Has not run for 30 hours/)
    expect((await s.store.listTasks({ type: 'duty_job_alert' }))[0]?.title).toMatch(/^Scheduled job needs a look: Daily backup/)
    expect((await w.dutyTable())[0]).toMatchObject({ name: 'Backup & monitoring', statusLabel: 'Covered' })
    expect(Du.jobProblems(Du.CORE_DUTY_JOBS.slice(0, 1), {}, Date.now(), {}, 'en')[0].detail).toBe('No record of it ever running')

    expect(coreKpis('en').find((k) => k.key === 'task_on_time')?.label).toBe('On-time task rate')
    const perf = createTeamPerformance({ core: s.core, now: () => new Date(t) })
    expect(perf.defs[0].label).toBe('On-time task rate')
    const plans = await perf.planWeek()
    expect(Object.values(plans)[0]?.some((p) => /^Find one thing in "/.test(p.title) || /^Keep /.test(p.title))).toBe(true)

    const al = createOwnerAlerts({ core: s.core, now: () => new Date(t) })
    expect(al.ruleOf('site_down').label).toBe('Site down')
    await al.raise({ kind: 'site_down', key: 'site:web', title: 'Home page is down', fingerprint: 'a' })
    t += 2 * h
    await al.raise({ kind: 'site_down', key: 'site:web', title: 'Home page is down', fingerprint: 'a' })
    await al.resolve('site_down', 'site:web')
    const list = await al.listFor('owner_a')
    expect(list[0].title).toBe('Recovered: Home page is down')
    expect(list[1].title).toBe('Still not fixed: Home page is down')
    expect(A.pushPayload({ id: 1, level: 'urgent', phase: 'recovered', title: 'Recovered: x', body: '', dedup_key: 'k' }, () => '/', 'en').title).toBe('[Recovered] x')
    expect(A.rollbackTitle({ name: 'The site', status: 'done', nth: 1, paused: false, reason: '' }, 'en')).toBe('The site was rolled back to the previous version')
  })
})
