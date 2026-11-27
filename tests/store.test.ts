/**
 * Store 合約測試：記憶體版與 Postgres 版跑同一份（tests/helpers/harness.ts），兩邊行為要一樣。
 */
import { describe, expect, it } from 'vitest'
import type { Json } from '../packages/core'
import { forEachStore, type Harness } from './helpers/harness'

const H = 3600_000
const iso = (ms: number) => new Date(ms).toISOString()

async function devTask(h: Harness, over: Record<string, unknown> = {}) {
  await h.ensureRoleRows(['cto', 'ops'])
  const parent = await h.store.insertTask({
    created_by: 'system', assignee: 'ops', type: 'chore', title: '原任務', payload: { detail: '要一份週報' }, status: 'doing', started_at: null,
    ref_type: null, ref_id: null, due_at: null, priority: 'normal', origin_assignee: 'ops', parent_task_id: null,
  })
  const t = await h.store.insertTask({
    created_by: 'ops', assignee: 'cto', type: 'build_tool', title: '補工具：weekly_report', status: 'doing', started_at: null,
    payload: { tool: 'weekly_report', need: '產週報', for_agent: 'ops', for_task: parent.id, dev: { state: 'queued', queued_at: iso(Date.now() - 1000), fails: 0 }, ...over } as Json,
    ref_type: null, ref_id: null, due_at: null, priority: 'normal', origin_assignee: 'cto', parent_task_id: parent.id, blocked_on: 'dev',
  })
  return { parent, t }
}

forEachStore((make) => {
  describe('任務查詢與樂觀鎖', () => {
    it('listTasks 條件、updateTask ifStatus／ifAttempts', async () => {
      const h = await make()
      await h.ensureRoleRows(['ops', 'cto'])
      const base = { created_by: 'system', title: 'x', payload: { branch: 'dev', n: 1 } as Json, started_at: null, ref_type: 'ci', ref_id: '9', due_at: iso(Date.now() - H), priority: 'normal' as const, origin_assignee: null, parent_task_id: null }
      const a = await h.store.insertTask({ ...base, assignee: 'ops', type: 'chore', status: 'todo' })
      const b = await h.store.insertTask({ ...base, assignee: 'cto', type: 'ci_fix', status: 'doing', priority: 'urgent' })
      expect((await h.store.listTasks({ status: ['todo'] })).map((t) => t.id)).toEqual([a.id])
      expect((await h.store.listTasks({ payloadContains: { branch: 'dev' }, assignee: 'cto' })).map((t) => t.id)).toEqual([b.id])
      expect((await h.store.listTasks({ payloadHas: 'branch', order: 'inbox' }))[0].id).toBe(b.id)
      expect((await h.store.listTasks({ dueBefore: iso(Date.now()), blockedOn: null })).length).toBe(2)
      expect((await h.store.listTasks({ notTypes: ['chore'] })).map((t) => t.id)).toEqual([b.id])
      expect(await h.store.updateTask(a.id, { status: 'doing', attempts: 1 }, { ifStatus: 'todo', ifAttempts: 0 })).toBe(true)
      expect(await h.store.updateTask(a.id, { status: 'doing', attempts: 2 }, { ifStatus: 'todo', ifAttempts: 0 })).toBe(false)
      expect((await h.store.getTask(a.id))?.attempts).toBe(1)
      await h.store.deleteTask(a.id)
      expect(await h.store.getTask(a.id)).toBeNull()
    })
  })

  describe('recordWork 的彙總窗', () => {
    it('同一窗第二列丟 duplicate key；updateActionIfRuns 是樂觀鎖', async () => {
      const h = await make()
      await h.ensureRoleRows(['ops'])
      const t = await h.store.insertTask({ created_by: 'ops', assignee: 'ops', type: 'adhoc', title: 'x', payload: null, status: 'doing', started_at: null, ref_type: null, ref_id: null, due_at: null, priority: 'normal', origin_assignee: null, parent_task_id: null })
      const row = { task_id: t.id, agent_id: 'ops', action: 'watch', level: 'L3' as const, input: { recorded: true, aggregate: 'hour', window_start: '2026-01-01T00:00:00.000Z' }, result: { counts: { n: 1 }, runs: 1 }, status: 'done' as const, approval_id: null, modified_by_owner: false, revert: null, summary: 'x' }
      const id = await h.store.insertAction(row)
      await expect(h.store.insertAction(row)).rejects.toThrow(/duplicate key/)
      expect((await h.store.findWindowAction('ops', 'watch', 'hour', '2026-01-01T00:00:00.000Z'))?.id).toBe(id)
      expect(await h.store.updateActionIfRuns(id, { result: { runs: 2 } }, 1)).toBe(true)
      expect(await h.store.updateActionIfRuns(id, { result: { runs: 3 } }, 1)).toBe(false)
    })
  })

  describe('設定、AI 呼叫、待確認', () => {
    it('agent_settings 讀寫與前綴列出', async () => {
      const h = await make()
      await h.store.setSetting('dev_pm', 'plan:v1', { a: 1 }, 'dev_pm')
      await h.store.setSetting('dev_pm', 'plan:v2', { a: 2 })
      await h.store.setSetting('dev_pm', 'review:v1', [1, 2])
      await h.store.setSetting('dev_pm', 'plan:v1', { a: 3 })
      expect((await h.store.getSetting('dev_pm', 'plan:v1'))?.value).toEqual({ a: 3 })
      expect((await h.store.listSettings('dev_pm', 'plan:')).map((s) => s.key)).toEqual(['plan:v1', 'plan:v2'])
      expect((await h.store.getSetting('dev_pm', 'review:v1'))?.value).toEqual([1, 2])
    })
    it('AI 呼叫算次數與金額、上限讀寫', async () => {
      const h = await make()
      const since = iso(Date.now() - H)
      await h.store.insertAiCall({ agent_id: 'ops', purpose: 'team:inbox:ops', via: 'subscription', model: null, cost_usd: 0 })
      await h.store.insertAiCall({ agent_id: 'ops', purpose: 'team:memory', via: 'api', model: 'm', cost_usd: 0.25 })
      expect(await h.store.countAiCalls({ since })).toEqual({ calls: 2, usd: 0.25 })
      expect(await h.store.countAiCalls({ since, purposePrefix: 'team:inbox' })).toEqual({ calls: 1, usd: 0 })
      expect(await h.store.countAiCalls({ since, via: 'api' })).toEqual({ calls: 1, usd: 0.25 })
      await h.store.upsertAiCap({ month: '2026-11-01', day_calls: 5, month_calls: 50, day_usd: 0, month_usd: 0 })
      expect(await h.store.getAiCap('2026-11-01')).toMatchObject({ day_calls: 5, month_calls: 50 })
    })
  })

  describe('本機開發佇列', () => {
    it('拿一張 → 心跳 → 寫好；不在 building 的回 false', async () => {
      const h = await make()
      const { t, parent } = await devTask(h)
      const now = Date.now()
      const job = await h.store.devClaim('mac', iso(now))
      expect(job).toMatchObject({ id: t.id, tool: 'weekly_report', for_agent: 'ops', fails: 0, parent: { id: parent.id, title: '原任務', detail: '要一份週報' } })
      expect(await h.store.devClaim('mac', iso(now))).toBeNull()
      expect(await h.store.devHeartbeat(t.id, iso(now + 60_000))).toBe(true)
      expect(await h.store.devDone(t.id, { commit: 'abc123', summary: '寫好了', files: ['a.ts'] }, iso(now + 120_000))).toBe(true)
      expect(await h.store.devDone(t.id, { commit: 'abc123', summary: '再一次', files: [] }, iso(now + 120_000))).toBe(false)
      const d = ((await h.store.getTask(t.id))?.payload as { dev: Record<string, unknown> }).dev
      expect(d).toMatchObject({ state: 'committed', commit: 'abc123', files: ['a.ts'], attempts: 1 })
      // 每一步記在技術長名下
      const acts = (await h.actions()).filter((a) => a.agent_id === 'cto' && a.action === 'dev_change')
      expect(acts.length).toBe(2)
    })
    it('卡在 building 超過 3 小時算失敗一次、失敗 2 次就 failed', async () => {
      const h = await make()
      const { t } = await devTask(h)
      const t0 = Date.now()
      await h.store.devClaim('mac', iso(t0))
      // 3 小時內不算
      expect(await h.store.devClaim('mac', iso(t0 + 2 * H))).toBeNull()
      // 超過 3 小時：算失敗一次、放回 queued，同一場就再拿回來
      const again = await h.store.devClaim('mac', iso(t0 + 3 * H + 60_000))
      expect(again).toMatchObject({ id: t.id, fails: 1 })
      expect(again?.last_error).toMatch(/3 小時/)
      // 第二次卡住：滿 2 次 → failed，不再拿
      expect(await h.store.devClaim('mac', iso(t0 + 7 * H))).toBeNull()
      const d = ((await h.store.getTask(t.id))?.payload as { dev: Record<string, unknown> }).dev
      expect(d).toMatchObject({ state: 'failed', fails: 2 })
    })
    it('devFail：第一次回 queued、第二次 failed', async () => {
      const h = await make()
      const { t } = await devTask(h)
      const now = Date.now()
      await h.store.devClaim('mac', iso(now))
      expect(await h.store.devFail(t.id, 'tsc 有錯', iso(now))).toBe('queued')
      expect(await h.store.devFail(t.id, '又錯', iso(now))).toBeNull()
      await h.store.devClaim('mac', iso(now))
      expect(await h.store.devFail(t.id, '還是錯', iso(now))).toBe('failed')
    })
  })

  describe('本機待辦表與指令信箱', () => {
    it('ai_local_jobs：領件、卡 30 分鐘放回、收尾、kind＋ref 不重複', async () => {
      const h = await make()
      const a = await h.store.insertLocalJob({ kind: 'rewrite', ref: 'r1', input: { x: 1 } })
      await h.store.insertLocalJob({ kind: 'other', ref: null })
      await expect(h.store.insertLocalJob({ kind: 'rewrite', ref: 'r1' })).rejects.toThrow(/duplicate key/)
      const now = Date.now()
      const got = await h.store.claimLocalJobs(['rewrite'], 'worker', 5, iso(now))
      expect(got.map((j) => j.id)).toEqual([a.id])
      expect(await h.store.claimLocalJobs(['rewrite'], 'worker', 5, iso(now + 10 * 60_000))).toEqual([])
      expect((await h.store.claimLocalJobs(['rewrite'], 'worker', 5, iso(now + 31 * 60_000))).map((j) => j.attempts)).toEqual([2])
      expect(await h.store.countLocalJobs()).toEqual({ rewrite: { claimed: 1 }, other: { queued: 1 } })
      expect(await h.store.finishLocalJob(a.id, { result: { ok: 1 } }, iso(now))).toBe('done')
      expect(await h.store.finishLocalJob(a.id, { error: 'x' }, iso(now))).toBeNull()
    })
    it('pm_commands：領件不重複、歷史只看本人做完的', async () => {
      const h = await make()
      const c1 = await h.store.insertPmCommand({ text: '這週營收多少', created_by: 'owner_a', created_by_owner: true })
      await h.store.insertPmCommand({ text: '幫我看客服', created_by: 'staff' })
      const got = await h.store.claimPmCommands(1, iso(Date.now()))
      expect(got.map((c) => c.id)).toEqual([c1.id])
      expect(got[0]).toMatchObject({ status: 'planning', answered_via: 'local' })
      expect((await h.store.claimPmCommands(5, iso(Date.now()))).length).toBe(1)
      await h.store.updatePmCommand(c1.id, { status: 'done', reply: '營收 100 萬' })
      expect((await h.store.pmHistory('owner_a', { limit: 20 })).map((c) => c.id)).toEqual([c1.id])
      expect(await h.store.pmHistory('owner_a', { limit: 20, q: '客服' })).toEqual([])
      expect(await h.store.pmHistory('staff', { limit: 20 })).toEqual([])
      expect(await h.store.countPmCommands('planning')).toBe(1)
    })
  })

  describe('員工記憶與自動測試', () => {
    it('agent_memory：新增、列出沒封存的、更新', async () => {
      const h = await make()
      const id = await h.store.insertMemory({ agent_id: 'ops', kind: 'pitfall', text: '週報要先查資料再寫', tags: ['weekly'] })
      await h.store.insertMemory({ agent_id: 'ops', kind: 'lesson', text: '第二則記憶內容', tags: [] })
      expect((await h.store.listMemories('ops')).map((m) => m.text)).toEqual(['第二則記憶內容', '週報要先查資料再寫'])
      await h.store.updateMemory(id, { archived_at: iso(Date.now()), uses: 3 })
      expect((await h.store.listMemories('ops')).length).toBe(1)
    })
    it('ci_runs：upsert、更新、最新一場', async () => {
      const h = await make()
      await h.store.upsertCiRun({ run_id: 11, branch: 'dev', sha: 'a1', event: 'push', status: 'running' })
      await h.store.upsertCiRun({ run_id: 11, branch: 'dev', sha: 'a1', event: 'push', commit_title: '改東西' })
      await h.store.updateCiRun(11, { status: 'failed', failed_tests: ['x 測試'], failed_count: 1, results: { unit: 'failure' } })
      expect(await h.store.getCiRun(11)).toMatchObject({ status: 'failed', commit_title: '改東西', failed_tests: ['x 測試'], results: { unit: 'failure' } })
      expect((await h.store.latestCiRun('push', iso(Date.now() - H)))?.run_id).toBe(11)
      expect(await h.store.latestCiRun('schedule', iso(Date.now() - H))).toBeNull()
    })
  })
})
