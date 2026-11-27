/**
 * PM 團隊接進收件匣：資深產品經理（pm）管開發 PM（dev_pm）與運營 PM（ops_pm）。
 *
 *   const pm = registerPmTeam({ inbox, runner, cadence, prdPath: 'docs/spec/<key>-prd.html', existing: { dev: 'docs/pm/dev-existing.md' } })
 *   await pm.ensureDailyTasks()      // 排程每天叫一次：三位 PM 每天一張、週一多一張規劃
 *
 * 開發 PM 每天（dev_daily_review）：補滿未來 4 期（缺的規劃、規則舊的重寫、輪到的細化；先讀 PRD 與「已經有的」清單）→
 *   完整的那幾期逐件派技術長（dev_request；花錢的先送決定人）→ 到期的期末回顧。
 * 運營 PM 每天（ops_daily_review）：同一套，期別是週、派給營運的員工（ops_action；花錢或動客人權益的先送決定人）。
 * 資深產品經理每天（pm_daily_followup）：追逾期任務、看三位 PM 的 4 期排滿沒、回顧跑了沒、內容對不對、跟版更撞不撞期，有問題派 pm_adjust 給那位 PM（不問老闆）。
 * 規劃用注入的 AiRunner（訂閱、本機模型或 API，任何一家；測試用假的）；結果存 agent_settings（plan:<期別>、review:<期別>）。
 */
import { readFileSync } from 'node:fs'
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import type { AiGuard } from '../inbox/aiGuard'
import type { Inbox } from '../inbox/inbox'
import type { AiRunner, Handler, HandlerCtx, StepOutcome } from '../inbox/types'
import { CORE_RULES } from '../rules'
import { mondayIn, ymdIn } from '../time'
import {
  checkPlan, DEFAULT_PLAN_CHECKS, duePeriods, findPmTeamIssues, needsPlanning, parsePmPlan, parseReview, planKey, planTaskKey, PM_PLAN_RULES,
  reviewContext, reviewKey, weekHorizon, type Cadence, type PeriodReview, type PlanCheck, type PlanSlot, type PmLine, type PmPlan,
} from './plans'

export const PM_PROMPT_PRD_MAX = 6000
export const PM_OVERDUE_WARN = 10
export const DEFAULT_DEV_AREAS = ['前台', '後台', 'App', 'AI團隊', '資料庫', '監控', '其他'] as const

export interface PmTeamOptions {
  inbox: Inbox
  runner?: AiRunner
  guard?: AiGuard
  cadence: Cadence
  /** PRD 檔（開發 PM 規劃前一定讀） */
  prdPath?: string
  /** 「已經有、不要再當新功能做」的清單檔（每條線一份，專案自己維護） */
  existing?: { dev?: string; ops?: string }
  readFile?: (path: string) => string
  /** 開發線的範圍選項 */
  devAreas?: readonly string[]
  /** 運營 PM 能派的員工 */
  opsAssignees?: readonly string[]
  /** 營運線從哪一週開始排（例：上線那週） */
  opsStartDate?: string
  /** 這天之前派出去的開發只規劃、不開工（任務標 start_after） */
  buildStart?: string
  /** 內容規則：計畫對不對（沒過退回重寫一次、還不過這次不存） */
  planChecks?: { dev?: PlanCheck[]; ops?: PlanCheck[] }
  /** 專案的數據摘要（規劃與回顧時帶進去） */
  dataSummary?: (line: 'dev' | 'ops', p: { from?: number; to?: number }) => Promise<string>
  ids?: { pm?: string; dev_pm?: string; ops_pm?: string; cto?: string }
  rules?: number
  now?: () => Date
}

/** 三位 PM 的工具（職位說明書 tools 照抄；範本的職位說明書用它） */
export const PM_TOOLS = {
  pm: { follow_up_tasks: 'L3', review_pm_team: 'L3', review_output: 'L3' },
  dev_pm: { plan_dev_roadmap: 'L3', assign_dev_request: 'L3', review_period: 'L3', site_release: 'L3' },
  ops_pm: { plan_ops_week: 'L3', assign_ops_task: 'L3', review_period: 'L3' },
} as const

export function registerPmTeam(o: PmTeamOptions) {
  const inbox = o.inbox
  const core: AgentCore = inbox.core
  const store = core.store
  const tz = core.project.timezone
  const now = o.now ?? (() => new Date())
  const ids = { pm: o.ids?.pm ?? 'pm', dev_pm: o.ids?.dev_pm ?? 'dev_pm', ops_pm: o.ids?.ops_pm ?? 'ops_pm', cto: o.ids?.cto ?? inbox.ids.cto }
  const rules = o.rules ?? PM_PLAN_RULES
  const read = o.readFile ?? ((p: string) => readFileSync(p, 'utf8'))
  const devAreas = o.devAreas ?? DEFAULT_DEV_AREAS
  const opsAssignees = o.opsAssignees ?? []
  const safeRead = (p?: string) => {
    if (!p) return ''
    try {
      return read(p)
    } catch {
      return ''
    }
  }

  const lineOf = (agentId: string): 'dev' | 'ops' => (agentId === ids.ops_pm ? 'ops' : 'dev')
  const agentOf = (line: 'dev' | 'ops') => (line === 'ops' ? ids.ops_pm : ids.dev_pm)
  const horizon = (line: 'dev' | 'ops'): PlanSlot[] =>
    line === 'dev' ? o.cadence.horizon(now().getTime()) : weekHorizon({ timezone: tz, now: now().getTime(), startDate: o.opsStartDate })

  async function plansOf(agentId: string): Promise<PmPlan[]> {
    return (await store.listSettings(agentId, 'plan:')).map((s) => s.value as unknown as PmPlan).filter((p) => p && p.period)
  }
  async function reviewsOf(agentId: string): Promise<PeriodReview[]> {
    return (await store.listSettings(agentId, 'review:')).map((s) => s.value as unknown as PeriodReview).filter((r) => r && r.period)
  }

  const htmlText = (s: string) => s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

  function planPrompt(line: 'dev' | 'ops', slot: PlanSlot, ctx: { prd: string; existing: string; reviews: string; others: string; data: string }) {
    const owners = line === 'dev' ? devAreas : opsAssignees
    return {
      system: `你是「${core.project.name}」的${line === 'dev' ? '開發 PM' : '運營 PM'}，要寫 ${slot.period}（${slot.date}）這一期的${slot.level === 'full' ? '完整需求' : '粗規劃（主題、目標、預計工作）'}。
共同規矩：
${CORE_RULES.map((r) => `- ${r}`).join('\n')}
規矩：先讀 PRD 與「已經有的」清單，已經有的不要再當新功能；每期至少 1 個原創點子；每件寫預期效果（盡量有數字）；花錢的寫 spend（金額），動到客人的錢或權益的 touches_customers=true（這兩種會先送老闆）。
${line === 'dev' ? `owner 填範圍：${owners.join('／')}` : `owner 填員工 id：${owners.join('、') || '（沒有可派的人就留空）'}`}
只回 JSON：{"theme":"主題（30 字內）","goals":["目標"],"items":[{"title":"一件事","why":"為什麼","owner":"…","size":"S|M|L","detail":"要做什麼${slot.level === 'full' ? '（具體）' : ''}","expected":"預期效果","spend":0,"touches_customers":false}],"ideas":[{"title":"原創點子","why":"為什麼","expected":"預期"}],"prd_updates":["PRD 要改哪一節"]}
繁體中文、台灣用語、不用 emoji、精簡。`,
      user: [
        ctx.prd ? `PRD（節錄）：\n${ctx.prd}` : 'PRD：（還沒有，照專案名稱與已經有的清單規劃，並在 prd_updates 寫要補哪幾節）',
        ctx.existing ? `已經有、不要再當新功能做：\n${ctx.existing}` : '',
        ctx.others ? `其他幾期已經排的：\n${ctx.others}` : '',
        ctx.reviews,
        ctx.data ? `數據：\n${ctx.data}` : '',
      ].filter(Boolean).join('\n\n'),
    }
  }

  async function callAi(agentId: string, purpose: string, system: string, user: string): Promise<string> {
    if (!o.runner) throw new Error('這個專案沒有接 AI（AiRunner），PM 規劃先停')
    if (o.guard) {
      const g = await o.guard.allowed()
      if (!g.ok) throw new Error(`AI 額度：${g.reason}，等額度恢復再規劃`)
    }
    let r: Awaited<ReturnType<AiRunner>>
    try {
      r = await o.runner({ agentId, purpose, system, user, tier: 'strong', difficulty: 'standard', maxTokens: 2500 })
    } catch (e) {
      await o.guard?.record({ agentId, purpose, difficulty: 'standard', error: e instanceof Error ? e.message : String(e) })
      throw e
    }
    await o.guard?.record({ agentId, purpose, model: r.model, via: r.via, costUsd: r.costUsd, difficulty: r.difficulty ?? 'standard', inputTokens: r.inputTokens, outputTokens: r.outputTokens, ok: true })
    return r.text
  }

  /** 規劃一期（act 的手）：讀 PRD → 叫 AI → 內容規則檢查（不過帶問題重寫一次）→ 存 plan:<期別> */
  async function planLine(line: 'dev' | 'ops', input: { period: string; date: string; level: 'full' | 'rough'; note?: string }, taskId: string): Promise<PmPlan> {
    const agentId = agentOf(line)
    const slot: PlanSlot = { ...input, index: 0 }
    const prd = line === 'dev' ? htmlText(safeRead(o.prdPath)).slice(0, PM_PROMPT_PRD_MAX) : htmlText(safeRead(o.prdPath)).slice(0, 2000)
    const existing = safeRead(line === 'dev' ? o.existing?.dev : o.existing?.ops).slice(0, 3000)
    const others = (await plansOf(agentId)).filter((p) => p.period !== slot.period).map((p) => `${p.period}「${p.theme}」：${p.items.map((i) => i.title).join('、')}`).join('\n')
    const reviews = reviewContext(await reviewsOf(agentId))
    const data = (await o.dataSummary?.(line, {}).catch(() => '')) ?? ''
    const pr = planPrompt(line, slot, { prd, existing, reviews, others, data })
    const checks = [...DEFAULT_PLAN_CHECKS, ...((line === 'dev' ? o.planChecks?.dev : o.planChecks?.ops) ?? [])]
    let feedback = ''
    const fixNote = input.note ? `\n\n這一期之前的版本被退回，要改：${input.note.slice(0, 1500)}` : ''
    for (let round = 0; round < 2; round++) {
      const raw = await callAi(agentId, `team:pm:${agentId}`, pr.system, pr.user + fixNote + (feedback ? `\n\n上一版沒過內容規則：${feedback}。照這些改寫。` : ''))
      const plan = parsePmPlan(raw, { line, slot, dataSummary: data, owners: line === 'dev' ? devAreas : opsAssignees })
      if (!plan) { feedback = '格式不對（要有 theme 與 items）'; continue }
      plan.rules = rules
      const problems = checkPlan(plan, checks)
      if (problems.length) { feedback = problems.join('；'); continue }
      plan.created_at = now().toISOString()
      await store.setSetting(agentId, planKey(plan.period), toJson(plan), agentId, taskId)
      return plan
    }
    throw new Error(`規劃 ${slot.period} 兩次都沒過：${feedback}`)
  }

  // ─────────── 動作 ───────────

  core.registerAction<{ period: string; date: string; level: 'full' | 'rough'; note?: string }, PmPlan>('plan_dev_roadmap', { ownerType: null,
    run: (i, ctx) => planLine('dev', i, ctx.taskId),
    summarize: (i) => `規劃開發 ${i.period}（${i.level === 'full' ? '完整需求' : '粗規劃'}）`,
  })
  core.registerAction<{ period: string; date: string; level: 'full' | 'rough'; note?: string }, PmPlan>('plan_ops_week', { ownerType: null,
    run: (i, ctx) => planLine('ops', i, ctx.taskId),
    summarize: (i) => `規劃營運 ${i.period} 這週（${i.level === 'full' ? '完整方案' : '粗規劃'}）`,
  })

  async function dispatchOnce(p: { type: string; assignee: string; key: string; title: string; payload: Record<string, unknown>; createdBy: string; parent: string }) {
    const dup = await store.listTasks({ type: p.type, refType: p.type, refId: p.key, limit: 1 })
    if (dup.length) return { skipped: 'already_dispatched', taskId: dup[0].id }
    const startAfter = o.buildStart && now().getTime() < Date.parse(`${o.buildStart}T00:00:00Z`) ? o.buildStart : null
    const { id } = await core.createTask({
      createdBy: p.createdBy, assignee: p.assignee, type: p.type, title: p.title.slice(0, 120), ref: { type: p.type, id: p.key },
      payload: { ...p.payload, parent_task: p.parent, ...(startAfter ? { start_after: startAfter } : {}) }, start: true, dueHours: 14 * 24,
    })
    return { taskId: id, start_after: startAfter }
  }

  core.registerAction<{ period: string; date: string; item: PmPlan['items'][number] }, unknown>('assign_dev_request', { ownerType: null,
    run: async (i, ctx) => dispatchOnce({
      type: 'dev_request', assignee: ids.cto, key: planTaskKey(i.period, i.item.title), title: `【${i.period}】${i.item.title}`, createdBy: ids.dev_pm, parent: ctx.taskId,
      payload: { period: i.period, release_date: i.date, item: i.item, flow: '開發 PM 派的需求：照 PRD 做、寫測試、CI 綠才算完成' },
    }),
    summarize: (i) => `派開發需求：${i.item.title}`,
    nothingHappened: (r) => !!(r as { skipped?: string }).skipped,
  })
  core.registerAction<{ period: string; date: string; item: PmPlan['items'][number] }, unknown>('assign_ops_task', { ownerType: null,
    run: async (i, ctx) => {
      const to = i.item.owner && core.getRole(i.item.owner) ? i.item.owner : null
      if (!to) throw new Error(`營運方案「${i.item.title}」沒有可派的員工（${i.item.owner || '空'}）`)
      return dispatchOnce({
        type: 'ops_action', assignee: to, key: planTaskKey(i.period, i.item.title), title: `【營運 ${i.period}】${i.item.title}`, createdBy: ids.ops_pm, parent: ctx.taskId,
        payload: { period: i.period, item: i.item, detail: i.item.detail },
      })
    },
    summarize: (i) => `派營運方案：${i.item.title}`,
    nothingHappened: (r) => !!(r as { skipped?: string }).skipped,
  })

  core.registerAction<{ period: string }, PeriodReview>('review_period', { ownerType: null,
    run: async (i, ctx) => {
      const agentId = ctx.agentId
      const line = lineOf(agentId)
      const plan = (await store.getSetting(agentId, planKey(i.period)))?.value as unknown as PmPlan | undefined
      if (!plan) throw new Error(`沒有 ${i.period} 的規劃`)
      const data = (await o.dataSummary?.(line, {}).catch(() => '')) ?? ''
      const raw = await callAi(agentId, `team:pm:review:${agentId}`,
        `你是「${core.project.name}」的 PM，寫 ${i.period} 這一期的期末回顧：逐件對照預期與實際。只用給你的數據下判斷，沒有數據就 verdict=unknown 並寫缺什麼，不要編數字。只回 JSON：{"summary":"整期結論","items":[{"title":"規劃書裡的標題（原字不改）","expected":"","actual":"","verdict":"hit|partial|miss|unknown","note":""}],"next_actions":["下一期要調整什麼"]}`,
        `規劃：${JSON.stringify(plan.items.map((x) => ({ title: x.title, expected: x.expected })))}\n數據：${data || '（沒有）'}`)
      const r = parseReview(raw, { line, period: plan.period, date: plan.date }, plan.items.map((x) => x.title), data, now().toISOString())
      if (!r) throw new Error('回顧格式不對')
      await store.setSetting(agentId, reviewKey(plan.period), toJson(r), agentId, ctx.taskId)
      return r
    },
    summarize: (i) => `期末回顧 ${i.period}`,
  })

  core.registerAction<Record<string, never>, { open: number; overdue: number; summary: string; warn: string | null }>('follow_up_tasks', { ownerType: null,
    run: async () => {
      const rows = await store.listTasks({ status: ['todo', 'doing'], notTypes: ['adhoc'], limit: 2000 })
      const late = rows.filter((r) => r.due_at && Date.parse(r.due_at) < now().getTime())
      const by = new Map<string, number>()
      for (const r of late) by.set(r.assignee, (by.get(r.assignee) ?? 0) + 1)
      const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
      const summary = `進行中 ${rows.length} 件、逾期 ${late.length} 件${top.length ? `（最多：${top.map(([a, n]) => `${a} ${n}`).join('、')}）` : ''}`
      return { open: rows.length, overdue: late.length, summary, warn: late.length >= PM_OVERDUE_WARN ? `逾期的任務有 ${late.length} 件，營運長會接手，資深產品經理在追。` : null }
    },
    summarize: () => '追各員工逾期的任務',
  })

  /** 資深產品經理：看兩位 PM 的 4 期、回顧、內容、撞期；有問題派 pm_adjust（同一天同一件只派一次） */
  core.registerAction<Record<string, never>, { issues: ReturnType<typeof findPmTeamIssues>; dispatched: number; summary: string }>('review_pm_team', { ownerType: null,
    run: async (_i, ctx) => {
      const t = now().getTime()
      const lines: PmLine[] = []
      const contentProblems: Record<string, string[]> = {}
      for (const line of ['dev', 'ops'] as const) {
        const agentId = agentOf(line)
        if (!core.getRole(agentId)) continue
        const plans = await plansOf(agentId)
        const reviewed = new Set((await reviewsOf(agentId)).map((r) => r.period))
        const due = duePeriods(line === 'ops' ? 'week' : 'release', plans, reviewed, t - 86_400_000, 5, o.cadence.releaseAt).map((p) => p.period)
        const expected = horizon(line)
        const exp = new Set(expected.map((e) => e.period))
        const checks = [...DEFAULT_PLAN_CHECKS, ...((line === 'dev' ? o.planChecks?.dev : o.planChecks?.ops) ?? [])]
        contentProblems[agentId] = plans.filter((p) => exp.has(p.period)).flatMap((p) => checkPlan(p, checks).map((x) => `${p.period}：${x}`))
        lines.push({ agentId, label: line === 'dev' ? '開發' : '營運', expected, plans, dueReviews: due, isOps: line === 'ops' })
      }
      const issues = findPmTeamIssues({ lines, releaseDates: o.cadence.horizon(t).map((s) => s.date), releaseAt: o.cadence.releaseAt, contentProblems })
      const today = ymdIn(tz, t)
      let dispatched = 0
      for (const is of issues) {
        const key = `${today}|${is.pm}|${is.kind}`
        if ((await store.listTasks({ type: 'pm_adjust', refType: 'pm_adjust', refId: key, limit: 1 })).length) continue
        await core.createTask({ createdBy: ids.pm, assignee: is.pm, type: 'pm_adjust', title: `【資深產品經理】${is.text}`.slice(0, 120), payload: { detail: is.text, kind: is.kind, by: ids.pm, parent_task: ctx.taskId }, ref: { type: 'pm_adjust', id: key }, dueHours: 48 })
        dispatched++
      }
      return { issues, dispatched, summary: issues.length ? `PM 追蹤：${issues.length} 項要調整（派 ${dispatched} 張）` : 'PM 的 4 期規劃、回顧、內容、時程都正常' }
    },
    summarize: () => '追蹤 PM 的規劃、回顧、內容與撞期',
    nothingHappened: (r) => !r.issues.length,
  })

  // ─────────── 處理器 ───────────

  const merge = (steps: StepOutcome[], label: string): StepOutcome => {
    const awaiting = steps.find((s) => s.kind === 'awaiting')
    if (awaiting) return awaiting
    // 有一件要老闆決定的（送不出待確認、只能請老闆處理）：整張任務交老闆，不能報成做完
    const owner = steps.find((s) => s.kind === 'needs_owner')
    if (owner) return owner
    const failed = steps.find((s) => s.kind === 'failed')
    if (failed && !steps.some((s) => s.kind === 'done')) return failed
    const retry = steps.find((s) => s.kind === 'retry')
    if (retry && !steps.some((s) => s.kind === 'done')) return retry
    const done = steps.filter((s) => s.kind === 'done') as Extract<StepOutcome, { kind: 'done' }>[]
    const bad = steps.filter((s) => s.kind === 'failed' || s.kind === 'retry')
    return { kind: 'done', summary: `${label}：${done.map((d) => d.summary).join('；').slice(0, 400) || '都已就緒'}${bad.length ? `（${bad.length} 件下次再試）` : ''}` }
  }

  /** 補滿一條線的未來 4 期，完整的那幾期逐件派工；花錢或動客人權益的先送決定人（同意＝照原本派） */
  async function ensureHorizon(ctx: HandlerCtx, line: 'dev' | 'ops'): Promise<StepOutcome[]> {
    const agentId = agentOf(line)
    const steps: StepOutcome[] = []
    for (const slot of horizon(line)) {
      const have = ((await store.getSetting(agentId, planKey(slot.period)))?.value ?? null) as unknown as PmPlan | null
      let plan = have
      const need = needsPlanning(have, slot, rules)
      if (need) {
        const p = await ctx.runAct(line === 'dev' ? 'plan_dev_roadmap' : 'plan_ops_week', { period: slot.period, date: slot.date, level: slot.level }, `${need === 'missing' ? '規劃' : need === 'stale' ? '照新規則重寫' : '細化'} ${slot.period}`)
        if (p.kind !== 'done') { steps.push(p); continue }
        plan = p.result as PmPlan
        steps.push({ kind: 'done', summary: `${plan.period}「${plan.theme}」${slot.level === 'full' ? '完整' : '粗'} ${plan.items.length} 件`, actionId: p.actionId })
      }
      if (!plan || slot.level !== 'full' || plan.level !== 'full') continue
      for (const item of plan.items) {
        const input = { period: plan.period, date: plan.date, item }
        const action = line === 'dev' ? 'assign_dev_request' : 'assign_ops_task'
        if (item.spend > 0 || item.touches_customers) {
          const pkey = `proposed:${planTaskKey(plan.period, item.title)}`
          if (await store.getSetting(agentId, pkey)) continue // 一件只送一次
          const type = item.spend > 0 ? 'spend' : 'customer_rights'
          const sent = await ctx.escalate(`${plan.period}「${item.title}」${item.spend > 0 ? `要花約 ${item.spend}（${core.project.currency}）` : '會動到客人的錢或權益'}`, type, { action, input }, {
            type, title: `${plan.period}「${item.title}」${item.spend > 0 ? `要花約 ${item.spend} ${core.project.currency}` : '會動到客人權益'}`.slice(0, 120),
            why: `${item.why || '照規劃'}。預期：${item.expected || '（沒寫）'}`.slice(0, 600),
            effect: `同意後照規劃派工做「${item.title}」；不同意這件就不做，這期其他工作照常。`,
            scope: `只有 ${plan.period} 的「${item.title}」這一件`, revertible: false,
          })
          steps.push(sent)
          // 真的送出去（或已經有出路）才記「送過了」；被擋、要重試的下一場再送
          if (sent.kind !== 'retry' && sent.kind !== 'failed') await store.setSetting(agentId, pkey, { at: now().toISOString(), task: ctx.task.id }, agentId, ctx.task.id)
          continue
        }
        const r = await ctx.runAct(action, input, `派工：${item.title}`)
        if (!(r.kind === 'done' && (r.result as { skipped?: string } | undefined)?.skipped)) steps.push(r)
      }
    }
    // 到期的期末回顧
    const plans = await plansOf(agentId)
    const reviewed = new Set((await reviewsOf(agentId)).map((r) => r.period))
    for (const p of duePeriods(line === 'ops' ? 'week' : 'release', plans, reviewed, now().getTime(), undefined, o.cadence.releaseAt)) {
      steps.push(await ctx.runAct('review_period', { period: p.period }, `期末回顧 ${p.period}`))
    }
    return steps
  }

  const devDaily: Handler = async (ctx) => merge(await ensureHorizon(ctx, 'dev'), '開發 PM 每日')
  const opsDaily: Handler = async (ctx) => merge(await ensureHorizon(ctx, 'ops'), '運營 PM 每日')
  inbox.registerHandler(`${ids.dev_pm}:dev_daily_review`, devDaily)
  inbox.registerHandler(`${ids.dev_pm}:dev_roadmap_plan`, devDaily)
  inbox.registerHandler(`${ids.ops_pm}:ops_daily_review`, opsDaily)
  inbox.registerHandler(`${ids.ops_pm}:ops_week_plan`, opsDaily)
  inbox.registerPmRefresher(ids.dev_pm, devDaily)
  inbox.registerPmRefresher(ids.ops_pm, opsDaily)
  inbox.registerHandler(`${ids.pm}:pm_daily_followup`, async (ctx) => {
    const steps = [await ctx.runAct('follow_up_tasks', {}, '追各員工逾期的任務'), await ctx.runAct('review_pm_team', {}, '追蹤 PM 的規劃、回顧、內容與撞期')]
    // 交叉審查（registerQuality 登記了 review_output、職位說明書也有這個動作才跑）：上級審開發 PM、運營 PM 的計畫內容
    if (ctx.role.tools.review_output && core.registry.getAction('review_output')) steps.push(await ctx.runAct('review_output', {}, '審 PM 的計畫內容'))
    return merge(steps, '資深產品經理每日')
  })
  for (const [name, desc] of [['plan_dev_roadmap', '規劃開發的一期'], ['plan_ops_week', '規劃營運的一週'], ['assign_dev_request', '派開發需求給技術長'], ['assign_ops_task', '派營運方案給員工'], ['review_period', '寫一期的期末回顧'], ['follow_up_tasks', '追逾期任務'], ['review_pm_team', '追蹤 PM 的規劃']] as const) {
    inbox.registerToolSpec(name, { desc, input: '{}', agents: [ids.pm, ids.dev_pm, ids.ops_pm] })
  }

  /** 排程每天叫一次：每位 PM 每天一張日常、週一另一張規劃（同一天不重開） */
  async function ensureDailyTasks(): Promise<string[]> {
    const t = now().getTime()
    const day = ymdIn(tz, t)
    const isMonday = mondayIn(tz, t) === day
    const want: { agent: string; type: string; title: string }[] = [
      { agent: ids.pm, type: 'pm_daily_followup', title: '每日：追逾期任務、看 PM 的 4 期規劃' },
      { agent: ids.dev_pm, type: 'dev_daily_review', title: '每日：補滿未來 4 期開發規劃、派工、回顧' },
      { agent: ids.ops_pm, type: 'ops_daily_review', title: '每日：補滿未來 4 週營運方案、派工、回顧' },
      ...(isMonday ? [{ agent: ids.dev_pm, type: 'dev_roadmap_plan', title: '每週一：細化開發路線' }, { agent: ids.ops_pm, type: 'ops_week_plan', title: '每週一：細化營運方案' }] : []),
    ]
    const made: string[] = []
    for (const w of want) {
      if (!core.getRole(w.agent)) continue
      const key = `${w.type}|${day}`
      if ((await store.listTasks({ refType: 'pm_daily', refId: key, limit: 1 })).length) continue
      const { id } = await core.createTask({ createdBy: ids.pm, assignee: w.agent, type: w.type, title: w.title, ref: { type: 'pm_daily', id: key } })
      made.push(id)
    }
    return made
  }

  return { ensureDailyTasks, ensureHorizon, planLine, plansOf, reviewsOf, horizon, ids }
}

export type PmTeam = ReturnType<typeof registerPmTeam>
