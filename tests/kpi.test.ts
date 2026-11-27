/**
 * K3-3 績效：週 KPI、目標只升不降、每週計劃（至少一件往上衝）、週五對帳、每月考核在假資料上算得出來。
 */
import { describe, expect, it } from 'vitest'
import { createTeamPerformance, kpi as K, INBOX_TOOLS } from '../packages/core'
import { forEachStore } from './helpers/harness'
import { baseRole, setup } from './helpers/setup'

describe('KPI 純函式', () => {
  it('達成率不封頂、狀態、只升不降', () => {
    expect(K.achievementPct({ direction: 'higher' }, 180, 100)).toBe(180)
    expect(K.achievementPct({ direction: 'lower' }, 24, 48)).toBe(200)
    expect(K.achievementPct({ direction: 'zero', zeroUnit: 1 }, 0, 0, 3)).toBe(120)
    expect(K.statusOf({ direction: 'higher' }, null, 1, 2, 0)).toBe('no_data')
    expect(K.statusOf({ direction: 'higher' }, 96, 85, 95, 0)).toBe('beat_stretch')
    expect(K.ratchet({ direction: 'higher', unit: 'pct', ceiling: 100 }, 85, 95, [90, 92])).toMatchObject({ target: 93.5 })
    expect(K.ratchet({ direction: 'higher', unit: 'pct', ceiling: 100 }, 85, 95, [90, 80])).toBeNull()
    expect(K.ratchet({ direction: 'lower', unit: 'hours', floor: 4 }, 48, 24, [30, 40])).toMatchObject({ target: 40 })
    expect(K.ratchet({ direction: 'zero', unit: 'count' }, 0, 2, [0, 0])).toBeNull()
    expect(K.gradeOf(121)).toBe('S')
    expect(K.gradeOf(69)).toBe('D')
  })
})

forEachStore((make) => {
  describe('createTeamPerformance', () => {
    it('算一週、連兩週達標目標往上調、排計劃（至少一件往上衝）、週五對帳、月考核', async () => {
      const now = Date.now()
      const h = await make()
      const { core, store } = await setup({}, { id: 'coo', title: '營運長', flagKey: 'agent_coo', tools: { ...INBOX_TOOLS, reassign_task: 'L3' }, duties: ['帶團隊、改派'] }, { harness: h, now: () => new Date(now) })
      core.defineRole(baseRole({ id: 'cto', title: '技術長', flagKey: 'agent_cto', tools: { dev_change: 'L3' }, duties: ['補工具'] }))
      await h.setFlag('agent_cto', true)
      // 這週：coo 做完 4 張、3 張準時
      for (let i = 0; i < 4; i++) {
        const { id } = await core.createTask({ createdBy: 'owner', assignee: 'coo', type: 'chore', title: `第 ${i} 件`, dueHours: i < 3 ? 5 : -1 })
        await store.updateTask(id, { status: 'done', finished_at: new Date(now).toISOString() })
      }
      const perf = createTeamPerformance({ core, now: () => new Date(now) })
      const rows = await perf.computeWeek()
      const onTime = rows.find((r) => r.key === 'task_on_time')!
      expect(onTime).toMatchObject({ actual: 75, sample: 4, target: 85, status: 'below' })
      expect(rows.find((r) => r.key === 'tool_turnaround')?.status).toBe('no_data')
      expect(rows.find((r) => r.key === 'ci_fix_open')).toMatchObject({ actual: 0, status: 'met', streak: 1 })
      // 假裝上週 90、這週 95：連兩週達標 → 目標往上調
      const w = K.weekWindow('Asia/Taipei', now)
      const prev = K.weekWindow('Asia/Taipei', Date.parse(w.ws) - 86_400_000)
      await store.setSetting('kpi', `week:${prev.monday}:task_on_time`, { key: 'task_on_time', week: prev.monday, actual: 90, sample: 5, target: 85, stretch: 95, achievement: 105.9, status: 'met', streak: 0 })
      for (let i = 0; i < 16; i++) {
        const { id } = await core.createTask({ createdBy: 'owner', assignee: 'coo', type: 'chore', title: `補 ${i}`, dueHours: 5 })
        await store.updateTask(id, { status: 'done', finished_at: new Date(now).toISOString() })
      }
      await perf.computeWeek() // 19/20 準時＝95
      const t = await perf.currentTarget(perf.defs.find((d) => d.key === 'task_on_time')!)
      expect(t.target).toBeGreaterThan(85)
      // 計劃：coo 有 KPI → 守住＋往上衝；cto 也有（tool_turnaround、ci_fix_open）
      const plans = await perf.planWeek()
      expect(plans.coo.some((p) => p.kind === 'stretch')).toBe(true)
      expect(plans.cto.some((p) => p.kind === 'stretch')).toBe(true)
      expect(await perf.planWeek()).toEqual({}) // 這週排過就不重排
      expect((await store.listTasks({ type: 'weekly_plan' })).length).toBe(2)
      const reviewed = await perf.reviewWeek()
      expect(reviewed.coo.find((p) => p.kpi_key === 'task_on_time')?.status).toBe('done')
      const month = new Date(now + 8 * 3600_000).toISOString().slice(0, 7)
      const mr = await perf.reviewMonth(month)
      expect(mr.coo.grade).not.toBeNull()
      expect(mr.coo.total).toBeGreaterThan(0)
    })
  })
})
