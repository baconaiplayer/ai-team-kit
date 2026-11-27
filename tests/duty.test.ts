/**
 * K3-2 職責框架：排程停了開 duty_job_alert、恢復自動結案、兩天沒恢復轉技術長；結果記在負責人名下；職責總表狀態；例行檢查。
 */
import { describe, expect, it } from 'vitest'
import { createDutyWatch, duty as Du, handleAiLocal, INBOX_TOOLS } from '../packages/core'
import { forEachStore } from './helpers/harness'
import { baseRole, setup } from './helpers/setup'

const H = 3600_000

describe('職責純函式', () => {
  it('jobProblems：從來沒跑、太久沒跑、最後一次失敗、近 24 小時有失敗', () => {
    const now = Date.parse('2026-11-20T00:00:00Z')
    const jobs = Du.CORE_DUTY_JOBS
    const p = Du.jobProblems(jobs, {
      inbox: { last_at: new Date(now - 5 * H).toISOString(), ok: true, error: null, fails: 0 },
      nightly_tests: { last_at: new Date(now - H).toISOString(), ok: false, error: 'exit 1', fails: 1 },
      pm_daily: { last_at: new Date(now - H).toISOString(), ok: true, error: null, fails: 2 },
      local_dev: { last_at: new Date(now - 10 * 60_000).toISOString(), ok: true, error: null, fails: 0 },
    }, now)
    expect(p.map((x) => `${x.key}:${x.reason}`)).toEqual(['inbox:stale', 'nightly_tests:failed', 'pm_daily:errors', 'backup:never', 'content_audit:never', 'memory_tidy:never'])
  })
  it('dutyStatus：有人負責／下班中／沒人負責／只有排程沒人看', () => {
    const on = (id: string) => id === 'pm'
    const a = (o: Partial<Du.DutyArea>): Du.DutyArea => ({ id: 'x', group: 'g', name: 'n', owner: 'pm', helpers: [], how: '', manual: '', ...o })
    expect(Du.dutyStatus(a({}), on)).toBe('ok')
    expect(Du.dutyStatus(a({ owner: 'cto' }), on)).toBe('off')
    expect(Du.dutyStatus(a({ owner: null }), on)).toBe('none')
    expect(Du.dutyStatus(a({ owner: null, scheduled: true }), on)).toBe('cron_only')
    expect(Du.dutyStatus(a({ id: 'planning', scheduled: true, owner: 'pm' }), on, [{ ...Du.CORE_DUTY_JOBS[2], owner: 'someone_else' }])).toBe('cron_only')
  })
})

forEachStore((make) => {
  describe('createDutyWatch', () => {
    it('停了開單給負責人 → 兩天沒恢復轉技術長 → 恢復自動結案（技術長那張跟著結）；結果記在負責人名下', async () => {
      let t = Date.now()
      const h = await make()
      const { core, store } = await setup({}, { id: 'sre', title: '系統監測員', flagKey: 'agent_sre', tools: { backup: 'L3', ...INBOX_TOOLS } }, { harness: h, now: () => new Date(t) })
      core.defineRole(baseRole({ id: 'cto', title: '技術長', flagKey: 'agent_cto', tools: { dev_change: 'L3' } }))
      await h.setFlag('agent_cto', true)
      const job: Du.DutyJob = { ...Du.CORE_DUTY_JOBS.find((j) => j.key === 'backup')!, maxGapHours: 26 }
      const w = createDutyWatch({ core, jobs: [job], areas: Du.CORE_DUTY_AREAS.filter((a) => a.id === 'operations'), now: () => new Date(t) })
      expect(w.configProblems()).toEqual([])
      // 本機排程經 ai-local 回報一次成功
      const res = await handleAiLocal({ method: 'POST', headers: { 'x-cron-secret': 's' }, body: { action: 'duty_run', job: 'backup', ok: true, result: { files: 3 } } }, { store, secret: 's', now: () => new Date(t) })
      expect(res.status).toBe(200)
      let rep = await w.runDutyWatch()
      expect(rep).toMatchObject({ ingested: 1, problems: [], opened: [] })
      expect((await h.actions()).find((a) => a.agent_id === 'sre')?.summary).toBe('備份完成（3 個檔）')
      // 30 小時沒跑 → 開單
      t += 30 * H
      rep = await w.runDutyWatch()
      expect(rep.problems.map((p) => p.reason)).toEqual(['stale'])
      const [alert] = await store.listTasks({ type: 'duty_job_alert' })
      expect(alert).toMatchObject({ assignee: 'sre', status: 'doing' })
      expect((await w.runDutyWatch()).opened).toEqual([]) // 不重開
      // 兩天沒恢復 → 技術長
      t += 49 * H
      rep = await w.runDutyWatch()
      expect(rep.escalated).toHaveLength(1)
      expect((await store.listTasks({ type: 'duty_job_fix' }))[0]).toMatchObject({ assignee: 'cto', parent_task_id: alert.id })
      // 恢復
      await w.recordRun('backup', true, { files: 1 })
      rep = await w.runDutyWatch()
      expect(rep.closed).toEqual([alert.id])
      expect((await store.getTask(alert.id))?.status).toBe('done')
      expect((await store.listTasks({ type: 'duty_job_fix' }))[0].status).toBe('done')
    })

    it('排程出錯：一小時只留一筆、加次數；最後一次失敗會開單', async () => {
      const t = Date.now()
      const h = await make()
      const { core } = await setup({}, { id: 'sre', title: '系統監測員', flagKey: 'agent_sre', tools: { backup: 'L3' } }, { harness: h, now: () => new Date(t) })
      const w = createDutyWatch({ core, jobs: [Du.CORE_DUTY_JOBS.find((j) => j.key === 'backup')!], areas: [], now: () => new Date(t) })
      await w.logDutyRun('backup', null, new Error('磁碟滿了'))
      await w.logDutyRun('backup', null, new Error('磁碟滿了'))
      const acts = (await h.actions()).filter((a) => a.status === 'failed')
      expect(acts).toHaveLength(1)
      expect(acts[0].summary).toBe('每天備份沒做成 2 次：磁碟滿了')
      await w.recordRun('backup', false, undefined, '磁碟滿了')
      expect((await w.runDutyWatch()).problems[0]).toMatchObject({ key: 'backup', reason: 'failed' })
    })

    it('職責總表與例行檢查（每天一張、週一才開週的、下班中的不開）', async () => {
      const t = Date.parse('2026-11-23T02:00:00Z') // 台北週一
      const h = await make()
      const { core, store } = await setup({}, { id: 'pm', title: '資深產品經理', flagKey: 'agent_pm', tools: { follow_up_tasks: 'L3' } }, { harness: h, now: () => new Date(t) })
      core.defineRole(baseRole({ id: 'coo', title: '營運長', flagKey: 'agent_coo', tools: { run_inbox: 'L3' } }))
      const w = createDutyWatch({
        core, jobs: Du.CORE_DUTY_JOBS.filter((j) => ['pm_daily', 'inbox'].includes(j.key)), areas: Du.CORE_DUTY_AREAS.filter((a) => ['planning', 'ai_team', 'release'].includes(a.id)), now: () => new Date(t),
        reviews: [
          { agent: 'pm', type: 'doc_sync_check', cadence: 'weekly', title: (l) => `檢查文件有沒有跟上（${l}）` },
          { agent: 'pm', type: 'daily_look', cadence: 'daily', title: (l) => `每日看一次（${l}）` },
          { agent: 'coo', type: 'coo_look', cadence: 'daily', title: (l) => `營運長每日（${l}）` },
        ],
      })
      const table = await w.dutyTable()
      expect(table.map((a) => `${a.id}:${a.status}`)).toEqual(['ai_team:off', 'planning:ok', 'release:none'])
      const made = await w.ensureReviewTasks()
      expect(made).toHaveLength(2) // coo 下班中（開關沒開）不開
      expect(await w.ensureReviewTasks()).toEqual([])
      expect((await store.listTasks({ type: 'doc_sync_check' }))[0].title).toBe('檢查文件有沒有跟上（2026-11-23）')
    })
  })
})
