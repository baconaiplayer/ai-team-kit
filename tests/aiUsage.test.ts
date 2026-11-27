/**
 * AI 用量：每次呼叫多記難度、token、有沒有用上、任務類型；用量報表（難度、模型、員工）、難度調整建議（只建議不自動改）、
 * 每天摘要週一那天帶上週用量。
 */
import { describe, expect, it } from 'vitest'
import {
  coreAlertSources, createAiGuard, createModelRouter, createOwnerAlerts, difficultyTuning, INBOX_TOOLS, usageReport, usageWeeklyLines, usageWeeklyText,
  type UsageReport,
} from '../packages/core'
import { planTask, ToolSpecs, type AiRunner, type InboxTask } from '../packages/core/inbox'
import type { UsageBucket } from '../packages/core/models/usage'
import { forEachStore } from './helpers/harness'
import { setup } from './helpers/setup'

const hourAgo = () => new Date(Date.now() - 3600_000).toISOString()
const hourLater = () => new Date(Date.now() + 3600_000).toISOString()

const bucket = (calls: number, failed: number, unknown = 0): UsageBucket => {
  const ok = calls - failed - unknown
  return { calls, ok, failed, unknown, okRate: ok + failed ? ok / (ok + failed) : null, inputTokens: 0, outputTokens: 0, costUsd: 0 }
}

describe('createModelRouter：token 數照接頭回的帶出來', () => {
  it('inputTokens／outputTokens 跟著回', async () => {
    const run = createModelRouter({ models: { light: [{ provider: 'p', model: 'm' }] }, providers: { p: async () => ({ text: 'hi', inputTokens: 12, outputTokens: 3 }) } })
    expect(await run({ agentId: 'ops', purpose: 'x', system: 's', user: 'u', tier: 'fast', difficulty: 'light' })).toMatchObject({ model: 'p/m', difficulty: 'light', inputTokens: 12, outputTokens: 3 })
  })
})

describe('difficultyTuning（純規則）', () => {
  const rep = (rows: UsageReport['byTaskType']) => ({ byTaskType: rows })
  it('light 失敗率到門檻、樣本夠 → 建議升一級；樣本不夠不建議', () => {
    const s = difficultyTuning(rep([{ ...bucket(10, 4), taskType: 'faq_reply', difficulty: 'light' }, { ...bucket(9, 9), taskType: 'tiny', difficulty: 'light' }]))
    expect(s).toEqual([expect.objectContaining({ taskType: 'faq_reply', from: 'light', to: 'standard', kind: 'upgrade', samples: 10, rate: 0.4 })])
    expect(s[0].text).toBe('任務類型 faq_reply 在 light 失敗率 40%（10 次），建議改 standard')
  })
  it('舊資料（不知道有沒有用上）不算樣本；standard 也常失敗就建議 heavy', () => {
    expect(difficultyTuning(rep([{ ...bucket(30, 4, 25), taskType: 'a', difficulty: 'light' }]))).toEqual([])
    const s = difficultyTuning(rep([{ ...bucket(10, 5), taskType: 'b', difficulty: 'light' }, { ...bucket(12, 6), taskType: 'b', difficulty: 'standard' }]))
    expect(s.map((x) => [x.from, x.to])).toEqual([['standard', 'heavy']])
  })
  it('heavy 幾乎都成功、樣本夠 → 建議試著降成 standard；已經照建議改過的不再建議', () => {
    const rows = [{ ...bucket(20, 0), taskType: 'deploy_regression', difficulty: 'heavy' as const }, { ...bucket(19, 0), taskType: 'few', difficulty: 'heavy' as const }]
    const s = difficultyTuning(rep(rows))
    expect(s).toEqual([expect.objectContaining({ taskType: 'deploy_regression', from: 'heavy', to: 'standard', kind: 'downgrade' })])
    expect(s[0].text).toMatch(/成功率 100%（20 次），可以試著改 standard/)
    expect(difficultyTuning(rep(rows), { current: { byType: { deploy_regression: 'standard' } } })).toEqual([])
    expect(difficultyTuning(rep([{ ...bucket(10, 4), taskType: 'faq_reply', difficulty: 'light' }]), { current: { byType: { faq_reply: 'standard' } } })).toEqual([])
  })
  it('門檻可以調', () => {
    const rows = [{ ...bucket(5, 1), taskType: 'x', difficulty: 'light' as const }]
    expect(difficultyTuning(rep(rows))).toEqual([])
    expect(difficultyTuning(rep(rows), { failRate: 0.2, minSamples: 5 })).toHaveLength(1)
  })
})

forEachStore((make) => {
  describe('agent_ai_calls 多記的欄位', () => {
    it('寫進去讀得回來；舊格式（沒有新欄位）照寫；失敗的不算額度', async () => {
      const h = await make()
      await h.store.insertAiCall({ agent_id: 'ops', purpose: 'team:inbox:ops', via: 'subscription', model: null, cost_usd: 0 })
      await h.store.insertAiCall({ agent_id: 'ops', purpose: 'team:inbox:ops', via: 'api', model: 'openai/mini', cost_usd: 0.5, difficulty: 'light', input_tokens: 100, output_tokens: 20, ok: true, task_type: 'chore' })
      await h.store.insertAiCall({ agent_id: 'ops', purpose: 'team:inbox:ops', via: 'api', model: null, cost_usd: 0, difficulty: 'standard', ok: false, task_type: 'chore', error: '每個模型都掛了' })
      const rows = await h.store.listAiCalls({ since: hourAgo(), until: hourLater() })
      expect(rows).toHaveLength(3)
      expect(rows[0]).toMatchObject({ difficulty: null, input_tokens: null, output_tokens: null, ok: null, task_type: null, error: null })
      expect(rows[1]).toMatchObject({ model: 'openai/mini', cost_usd: 0.5, difficulty: 'light', input_tokens: 100, output_tokens: 20, ok: true, task_type: 'chore', error: null })
      expect(typeof rows[1].created_at).toBe('string')
      expect(rows[2]).toMatchObject({ ok: false, error: '每個模型都掛了' })
      expect(await h.store.countAiCalls({ since: hourAgo() })).toEqual({ calls: 2, usd: 0.5 })
      expect(await h.store.listAiCalls({ since: hourAgo(), until: hourAgo() })).toEqual([])
    })

    it('guard.record 帶難度、token、ok、任務類型；error 有值＝ok false、不算額度', async () => {
      const h = await make()
      const g = createAiGuard({ store: h.store, timezone: 'Asia/Taipei', defaults: { day_calls: 1, month_calls: 10 } })
      await g.record({ agentId: 'ops', purpose: 'p', model: 'x/y', via: 'subscription', difficulty: 'heavy', inputTokens: 5, outputTokens: 7, ok: true, taskType: 't' })
      await g.record({ agentId: 'ops', purpose: 'p', difficulty: 'light', error: '逾時', ok: true })
      const rows = await h.store.listAiCalls({ since: hourAgo() })
      expect(rows.map((r) => [r.difficulty, r.input_tokens, r.output_tokens, r.ok, r.task_type, r.error])).toEqual([['heavy', 5, 7, true, 't', null], ['light', null, null, false, null, '逾時']])
      expect((await g.usage()).dayCalls).toBe(1)
    })
  })

  describe('收件匣規劃器記帳', () => {
    async function rig(runner: AiRunner) {
      const s = await setup({}, { tools: { ...INBOX_TOOLS, tidy: 'L3' } }, { harness: await make() })
      s.core.registerAction('tidy', { ownerType: null, run: async () => 1 })
      const specs = new ToolSpecs()
      specs.register('tidy', { desc: '整理資料', input: '{}' })
      const guard = createAiGuard({ store: s.store, timezone: 'Asia/Taipei' })
      const { id } = await s.core.createTask({ createdBy: 'owner', assignee: 'ops', type: 'chore', title: '雜事', payload: {} })
      const task = (await s.store.getTask(id)) as InboxTask
      const out = await planTask({ core: s.core, specs, runner, guard }, s.role, task)
      return { ...s, out, rows: await s.store.listAiCalls({ since: hourAgo() }) }
    }

    it('回答不能用＝ok false；第二次拿到計畫＝ok true；記實際難度、token、任務類型', async () => {
      let n = 0
      const r = await rig(async (req) => {
        n++
        const text = n === 1 ? '不是 JSON' : JSON.stringify({ plan: 'act', action: 'tidy', input: {} })
        return { text, model: `p/${req.difficulty}`, via: 'subscription', difficulty: req.difficulty, inputTokens: 40 * n, outputTokens: 9 }
      })
      expect(r.out.plan).toMatchObject({ plan: 'act', action: 'tidy' })
      expect(r.rows.map((x) => [x.difficulty, x.ok, x.task_type, x.input_tokens, x.model])).toEqual([
        ['standard', false, 'chore', 40, 'p/standard'],
        ['heavy', true, 'chore', 80, 'p/heavy'],
      ])
    })

    it('runner 丟錯：記一列失敗（不算額度），runner 回的難度優先', async () => {
      let n = 0
      const r = await rig(async () => {
        if (++n === 1) throw new Error('模型都掛了')
        return { text: JSON.stringify({ plan: 'act', action: 'tidy', input: {} }), difficulty: 'standard', model: 'p/m' } // 路由回的難度蓋過要的 heavy
      })
      expect(r.rows.map((x) => [x.difficulty, x.ok, x.error])).toEqual([['standard', false, '模型都掛了'], ['standard', true, null]])
      expect(await r.store.countAiCalls({ since: hourAgo() })).toEqual({ calls: 1, usd: 0 })
    })
  })

  describe('usageReport', () => {
    it('照難度、模型、員工（最多的在前）、任務類型統計次數、成功率、token、金額', async () => {
      const h = await make()
      const ins = (agent: string, model: string | null, d: 'light' | 'standard' | 'heavy' | null, ok: boolean | null, usd = 0, type: string | null = null, tokens = 0) =>
        h.store.insertAiCall({ agent_id: agent, purpose: `team:inbox:${agent}`, via: usd ? 'api' : 'subscription', model, cost_usd: usd, difficulty: d, ok, task_type: type, input_tokens: tokens, output_tokens: tokens ? 10 : null, error: ok === false && !model ? '掛了' : null })
      await ins('ops', 'ollama/small', 'light', true, 0, 'faq', 100)
      await ins('ops', 'ollama/small', 'light', false, 0, 'faq', 100)
      await ins('ops', null, 'light', false, 0, 'faq')
      await ins('cs', 'anthropic/big', 'heavy', true, 1.25, null, 1000)
      await ins('cs', 'anthropic/big', 'heavy', true, 0.75, null, 1000)
      await ins('old', null, null, null)
      const r = await usageReport(h.store, { since: hourAgo(), until: hourLater(), topAgents: 2 })
      expect(r.total).toMatchObject({ calls: 6, ok: 3, failed: 2, unknown: 1, okRate: 0.6, inputTokens: 2200, outputTokens: 40, costUsd: 2 })
      expect(r.byDifficulty.map((b) => [b.difficulty, b.calls, b.okRate])).toEqual([['light', 3, 0.333], ['heavy', 2, 1], ['unknown', 1, null]])
      expect(r.byModel.map((b) => [b.model, b.calls])).toEqual([['anthropic/big', 2], ['（沒拿到回答）', 2], ['ollama/small', 2]])
      expect(r.byAgent.map((b) => [b.agentId, b.calls, b.costUsd])).toEqual([['cs', 2, 2], ['ops', 3, 0]])
      expect(r.byTaskType).toEqual([expect.objectContaining({ taskType: 'faq', difficulty: 'light', calls: 3, ok: 1, failed: 2 })])
      const lines = usageWeeklyLines(r, difficultyTuning(r, { minSamples: 3 }))
      expect(lines[0]).toBe('AI 用量：6 次、成功 60%、US$2.00、token 進 2.2k／出 40')
      expect(lines[1]).toBe('・難度：簡單 3 次（33%）、困難 2 次（100%）、舊資料 1 次')
      expect(lines.join('\n')).toMatch(/用最多：cs 2 次、US\$2\.00；ops 3 次/)
      expect(lines.join('\n')).toMatch(/建議調難度（改 aiteam\.config\.ts 的 difficulty\.byType[^\n]*\n・任務類型 faq 在 light 失敗率 67%（3 次），建議改 standard/)
      expect(usageWeeklyText(await usageReport(h.store, { since: hourLater() }))).toBe('AI 用量：這段期間沒有呼叫')
    })
  })

  describe('每天摘要：週一帶上週 AI 用量', () => {
    // 呼叫是「現在」寫的（Postgres 用 now()），摘要時間設成下一個週一 08:31（台北），上週七天一定包含現在
    const nextMonday = () => {
      const tw = new Date(Date.now() + 8 * 3600_000)
      let d = Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth(), tw.getUTCDate())
      do d += 86_400_000; while (new Date(d).getUTCDay() !== 1)
      return new Date(d + (8 * 60 + 31) * 60_000 - 8 * 3600_000)
    }
    async function digestBody(sourcesOpt: Parameters<typeof coreAlertSources>[0], at: Date) {
      const h = await make()
      for (let i = 0; i < 10; i++) await h.store.insertAiCall({ agent_id: 'ops', purpose: 'team:inbox:ops', via: 'subscription', model: 'p/m', cost_usd: 0, difficulty: 'light', ok: i >= 5, task_type: 'faq_reply' })
      const s = await setup({}, {}, { harness: h, now: () => at })
      await h.setFlag('owner_alerts', true)
      const al = createOwnerAlerts({ core: s.core, sources: coreAlertSources(sourcesOpt), now: () => at })
      await al.run()
      return (await s.store.listAlerts({ kind: 'digest' }))[0]?.body ?? ''
    }

    it('週一那天：上週用量＋建議；其他天不帶；aiUsage: false 關掉', async () => {
      const mon = nextMonday()
      const body = await digestBody({}, mon)
      expect(body).toContain('昨天自動修了 0 件')
      expect(body).toMatch(/上週 AI 用量：10 次、成功 50%/)
      expect(body).toContain('・任務類型 faq_reply 在 light 失敗率 50%（10 次），建議改 standard')
      expect(await digestBody({}, new Date(mon.getTime() + 86_400_000))).not.toContain('AI 用量')
      expect(await digestBody({ aiUsage: false }, mon)).not.toContain('AI 用量')
      expect(await digestBody({ aiUsage: { weekday: 2 } }, mon)).not.toContain('AI 用量')
      const strict = await digestBody({ aiUsage: { tuning: { minSamples: 11 } } }, mon)
      expect(strict).toContain('上週 AI 用量')
      expect(strict).not.toContain('建議調難度')
    })
  })
})
