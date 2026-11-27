/**
 * K2-4：recordWork（每小時併一列、summary 去個資）、通知接頭、agents:sync。
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentsSync, createNotifier, emailSender, lineSender, slackSender, telegramSender, webhookSender, loadRolesFromDir, MemoryStore, defineProject, type FetchLike } from '../packages/core'
import { forEachStore } from './helpers/harness'
import { setup } from './helpers/setup'

const H = 3600_000

forEachStore((make) => {
  describe('recordWork', () => {
    it('記一筆：寫 agent_actions＋action_logs、adhoc 任務收成 done；summary 去個資', async () => {
      const { core, h } = await setup({}, { tools: { daily_check: 'L3' } }, { harness: await make() })
      const r = await core.recordWork('ops', 'daily_check', '回了 someone@example.com 的信、處理 #28417063 的退款')
      expect(r.status).toBe('recorded')
      const [a] = await h.actions()
      expect(a.summary).toBe('回了 [信箱] 的信、處理 [會員] 的退款')
      expect(a.action_log_id).not.toBeNull()
      expect((await h.logs())[0]).toMatchObject({ actor: 'ops', action: 'daily_check' })
      expect((await core.getTask(a.task_id))?.status).toBe('done')
    })

    it('換不乾淨的整句省略', async () => {
      const { core, h } = await setup({}, { tools: { daily_check: 'L3' } }, { harness: await make() })
      await core.recordWork('ops', 'daily_check', '帳號 9'.padEnd(8, '9') + ' ' + 'U' + 'f'.repeat(20))
      expect((await h.actions())[0].summary).toMatch(/已省略|\[/)
      expect((await h.actions())[0].summary).not.toMatch(/\d{6,}/)
    })

    it('開關關著、說明書沒列、紅線：不記、不丟例外', async () => {
      const { core, h } = await setup({}, { tools: { daily_check: 'L3', drop_table: 'L3' } }, { harness: await make() })
      expect((await core.recordWork('ops', 'nope', 'x')).status).toBe('skipped')
      expect(await core.recordWork('ops', 'drop_table', 'x')).toMatchObject({ status: 'skipped', reason: 'red_line' })
      await h.setFlag('agent_ops', false)
      expect(await core.recordWork('ops', 'daily_check', 'x')).toMatchObject({ status: 'skipped', reason: 'flag_off' })
      expect(await h.count('actions')).toBe(0)
      expect(await core.recordWork('ghost', 'daily_check', 'x')).toMatchObject({ status: 'skipped', reason: 'unknown_agent' })
    })

    it('每小時併一列：同一小時加總、下一小時新的一列；兩場同時進同一窗不會掉數', async () => {
      let t = Date.parse('2026-11-12T02:10:00Z') // 台北 10:10
      const { core, h } = await setup({}, { tools: { watch: 'L3' } }, { harness: await make(), now: () => new Date(t) })
      const agg = (n: number) => ({ aggregate: { window: 'hour' as const, counts: { alerts: n }, render: (c: Record<string, number>) => `這小時看到 ${c.alerts} 個警報` } })
      expect((await core.recordWork('ops', 'watch', '', agg(2))).status).toBe('recorded')
      t += 20 * 60_000
      expect((await core.recordWork('ops', 'watch', '', agg(3))).status).toBe('aggregated')
      let acts = await h.actions()
      expect(acts).toHaveLength(1)
      expect(acts[0].summary).toBe('這小時看到 5 個警報')
      expect(acts[0].result).toMatchObject({ counts: { alerts: 5 }, runs: 2 })
      // 同時兩場
      await Promise.all([core.recordWork('ops', 'watch', '', agg(1)), core.recordWork('ops', 'watch', '', agg(1))])
      acts = await h.actions()
      expect(acts).toHaveLength(1)
      expect((acts[0].result as { counts: { alerts: number } }).counts.alerts).toBe(7)
      // 下一小時（台北 11:05）
      t = Date.parse('2026-11-12T03:05:00Z')
      expect((await core.recordWork('ops', 'watch', '', agg(1))).status).toBe('recorded')
      expect(await h.actions()).toHaveLength(2)
      // 併列不會多建空的 adhoc 任務
      expect((await h.store.listTasks({ type: 'adhoc' })).length).toBe(2)
    })

    it('時區照專案設定：窗的起點是那個時區的整點', async () => {
      const t = Date.parse('2026-11-12T02:40:00Z')
      const { core, h } = await setup({ timezone: 'Asia/Kolkata' }, { tools: { watch: 'L3' } }, { harness: await make(), now: () => new Date(t) })
      await core.recordWork('ops', 'watch', '', { aggregate: { window: 'hour', counts: { n: 1 }, render: (c) => `${c.n}` } })
      // 印度 UTC+5:30：02:40Z＝08:10 當地 → 窗起點 08:00 當地＝02:30Z
      expect(((await h.actions())[0].input as { window_start: string }).window_start).toBe('2026-11-12T02:30:00.000Z')
      void H
    })
  })
})

describe('通知接頭', () => {
  it('待確認不推、已做照員工開關、總開關、多個接頭都送；送不出去不丟例外', async () => {
    const store = new MemoryStore()
    const sent: string[] = []
    const calls: { url: string; body: string; auth: string }[] = []
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, body: init.body, auth: init.headers.Authorization })
      return { ok: false, status: 429, text: async () => '月額度用完' }
    }
    const results: unknown[] = []
    const notify = createNotifier({
      store, flagKey: 'notify_agent', envLabel: '（測試站）',
      senders: [lineSender({ token: 'tok', to: 'group1', fetch }), emailSender({ send: async (p) => { sent.push(`${p.subject}|${p.text}`) } })],
      onResult: (r) => results.push(r),
    })
    await notify('【待確認 ABC123】要花錢', { agentId: 'ops', kind: 'approval' })
    await notify('【已做 #1】整理完', { agentId: 'ops', kind: 'done' })
    expect(calls).toHaveLength(0) // 總開關查不到＝關
    store.setFlag('notify_agent', true)
    await notify('【已做 #1】整理完', { agentId: 'ops', kind: 'done' })
    expect(calls).toHaveLength(0) // agent_notify_ops 查不到＝關
    store.setFlag('agent_notify_ops', true)
    await notify('【已做 #1】整理完', { agentId: 'ops', kind: 'done' })
    await notify('【已駁回】x', { agentId: 'ops', kind: 'rejected' })
    expect(calls).toHaveLength(2)
    expect(JSON.parse(calls[0].body)).toEqual({ to: 'group1', messages: [{ type: 'text', text: '【已做 #1】整理完\n（測試站）' }] })
    expect(calls[0].auth).toBe('Bearer tok')
    expect(sent[0]).toBe('【已做 #1】整理完|【已做 #1】整理完\n（測試站）')
    expect(results.at(-1)).toMatchObject({ results: [{ sender: 'line', ok: false, error: 'LINE 429：月額度用完' }, { sender: 'email', ok: true }] })
  })

  it('Telegram、Slack、通用 Webhook：送對網址與內容；失敗回錯誤不丟例外', async () => {
    const calls: { url: string; body: unknown }[] = []
    const ok: FetchLike = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, text: async () => '' } }
    const meta = { agentId: 'ops', kind: 'done' as const }
    expect(await telegramSender({ botToken: 'BOT', chatId: -100123, fetch: ok }).send('嗨', meta)).toEqual({ ok: true })
    expect(calls[0]).toEqual({ url: 'https://api.telegram.org/botBOT/sendMessage', body: { chat_id: -100123, text: '嗨', disable_web_page_preview: true } })
    await slackSender({ webhookUrl: 'https://hooks.slack.test/x', fetch: ok }).send('嗨', meta)
    expect(calls[1]).toEqual({ url: 'https://hooks.slack.test/x', body: { text: '嗨' } })
    await webhookSender({ url: 'https://example.test/hook', fetch: ok }).send('嗨', meta)
    expect(calls[2]).toEqual({ url: 'https://example.test/hook', body: { text: '嗨', kind: 'done', agent_id: 'ops' } })
    expect((await telegramSender({ botToken: 'B', chatId: 1, fetch: ok }).send('x'.repeat(5000))) && (calls[3].body as { text: string }).text).toHaveLength(4096)
    const bad: FetchLike = async () => { throw new Error('連不上') }
    expect(await telegramSender({ botToken: 'B', chatId: 1, fetch: bad }).send('x')).toEqual({ ok: false, error: '連不上' })
    const no: FetchLike = async () => ({ ok: false, status: 401, text: async () => 'Unauthorized' })
    expect(await slackSender({ webhookUrl: 'u', fetch: no }).send('x')).toEqual({ ok: false, error: 'Slack 401：Unauthorized' })
  })
})

describe('agents:sync', () => {
  it('讀 agents/ 的職位說明書（底線開頭不讀）、鏡射進資料庫、補開關', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-agents-'))
    const role = (id: string, en: boolean) => `export default ${JSON.stringify({ id, title: id, department: '產品部', reportsTo: 'owner', duties: ['x'], kpis: [], schedule: [], reads: [], tools: { a: 'L3' }, dailyCaps: {}, budgetMonth: 0, flagKey: `agent_${id}`, enabledByDefault: en, stage: 'live' })}\n`
    writeFileSync(join(dir, 'pm.mjs'), role('pm', true))
    writeFileSync(join(dir, 'dev_pm.mjs'), role('dev_pm', false))
    writeFileSync(join(dir, '_shared.mjs'), 'export const x = 1\n')
    const roles = await loadRolesFromDir(dir)
    expect(roles.map((r) => r.id)).toEqual(['dev_pm', 'pm'])
    const store = new MemoryStore()
    const project = defineProject({ key: 'demo', name: '示範', deciders: ['a'] })
    const rep = await agentsSync({ store, project, dir })
    expect(rep.ids).toEqual(['dev_pm', 'pm'])
    expect(store.roles.get('pm')?.department).toBe('產品部')
    expect(store.flags.get('agent_pm')?.enabled).toBe(true)
    expect(store.flags.get('agent_dev_pm')?.enabled).toBe(false)
    writeFileSync(join(dir, 'bad.mjs'), 'export default { id: "Bad Id" }\n')
    await expect(loadRolesFromDir(dir)).rejects.toThrow()
  })
})
