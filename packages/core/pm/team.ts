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
import { tr } from '../i18n'
import { coreRules } from '../rules'
import { mondayIn, ymdIn } from '../time'
import { M } from './messages'
import {
  checkPlan, defaultPlanChecks, duePeriods, findPmTeamIssues, needsPlanning, parsePmPlan, parseReview, planKey, planTaskKey, PM_PLAN_RULES,
  reviewContext, reviewKey, weekHorizon, type Cadence, type PeriodReview, type PlanCheck, type PlanSlot, type PmLine, type PmPlan,
} from './plans'

export const PM_PROMPT_PRD_MAX = 6000
export const PM_OVERDUE_WARN = 10
export const DEFAULT_DEV_AREAS = ['前台', '後台', 'App', 'AI團隊', '資料庫', '監控', '其他'] as const
/** 專案 locale 是 en、又沒給 devAreas 時用的範圍 */
export const DEFAULT_DEV_AREAS_EN = ['Storefront', 'Admin', 'App', 'AI team', 'Database', 'Monitoring', 'Other'] as const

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
  const locale = core.project.locale
  const t = tr(M, locale)
  const listSep = t('listSep')
  const planChecks = defaultPlanChecks(locale)
  const devAreas = o.devAreas ?? (locale === 'en' ? DEFAULT_DEV_AREAS_EN : DEFAULT_DEV_AREAS)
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
      system: t('planSystem', {
        project: core.project.name, role: line === 'dev' ? t('roleDevPm') : t('roleOpsPm'), period: slot.period, date: slot.date, full: slot.level === 'full',
        rules: coreRules(locale).map((r) => `- ${r}`).join('\n'),
        owners: line === 'dev' ? t('ownersDev', { s: owners.join(locale === 'en' ? ' / ' : '／') }) : t('ownersOps', { s: owners.join(listSep) || t('ownersNone') }),
      }),
      user: [
        ctx.prd ? t('ctxPrd', { s: ctx.prd }) : t('ctxNoPrd'),
        ctx.existing ? t('ctxExisting', { s: ctx.existing }) : '',
        ctx.others ? t('ctxOthers', { s: ctx.others }) : '',
        ctx.reviews,
        ctx.data ? t('ctxData', { s: ctx.data }) : '',
      ].filter(Boolean).join('\n\n'),
    }
  }

  async function callAi(agentId: string, purpose: string, system: string, user: string): Promise<string> {
    if (!o.runner) throw new Error(t('noRunner'))
    if (o.guard) {
      const g = await o.guard.allowed()
      if (!g.ok) throw new Error(t('quota', { s: String(g.reason) }))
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
    const others = (await plansOf(agentId)).filter((p) => p.period !== slot.period).map((p) => t('otherPlan', { p: p.period, theme: p.theme, items: p.items.map((i) => i.title).join(listSep) })).join('\n')
    const reviews = reviewContext(await reviewsOf(agentId), 2, locale)
    const data = (await o.dataSummary?.(line, {}).catch(() => '')) ?? ''
    const pr = planPrompt(line, slot, { prd, existing, reviews, others, data })
    const checks = [...planChecks, ...((line === 'dev' ? o.planChecks?.dev : o.planChecks?.ops) ?? [])]
    let feedback = ''
    const fixNote = input.note ? t('fixNote', { s: input.note.slice(0, 1500) }) : ''
    for (let round = 0; round < 2; round++) {
      const raw = await callAi(agentId, `team:pm:${agentId}`, pr.system, pr.user + fixNote + (feedback ? t('feedback', { s: feedback }) : ''))
      const plan = parsePmPlan(raw, { line, slot, dataSummary: data, owners: line === 'dev' ? devAreas : opsAssignees })
      if (!plan) { feedback = t('badFormat'); continue }
      plan.rules = rules
      const problems = checkPlan(plan, checks, locale)
      if (problems.length) { feedback = problems.join(t('semiSep')); continue }
      plan.created_at = now().toISOString()
      await store.setSetting(agentId, planKey(plan.period), toJson(plan), agentId, taskId)
      return plan
    }
    throw new Error(t('planFailed', { p: slot.period, s: feedback }))
  }

  // ─────────── 動作 ───────────

  core.registerAction<{ period: string; date: string; level: 'full' | 'rough'; note?: string }, PmPlan>('plan_dev_roadmap', { ownerType: null,
    run: (i, ctx) => planLine('dev', i, ctx.taskId),
    summarize: (i) => t('sumPlanDev', { p: i.period, full: i.level === 'full' }),
  })
  core.registerAction<{ period: string; date: string; level: 'full' | 'rough'; note?: string }, PmPlan>('plan_ops_week', { ownerType: null,
    run: (i, ctx) => planLine('ops', i, ctx.taskId),
    summarize: (i) => t('sumPlanOps', { p: i.period, full: i.level === 'full' }),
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
      type: 'dev_request', assignee: ids.cto, key: planTaskKey(i.period, i.item.title), title: t('devTaskTitle', { p: i.period, s: i.item.title }), createdBy: ids.dev_pm, parent: ctx.taskId,
      payload: { period: i.period, release_date: i.date, item: i.item, flow: t('devFlow') },
    }),
    summarize: (i) => t('sumAssignDev', { s: i.item.title }),
    nothingHappened: (r) => !!(r as { skipped?: string }).skipped,
  })
  core.registerAction<{ period: string; date: string; item: PmPlan['items'][number] }, unknown>('assign_ops_task', { ownerType: null,
    run: async (i, ctx) => {
      const to = i.item.owner && core.getRole(i.item.owner) ? i.item.owner : null
      if (!to) throw new Error(t('noOpsAssignee', { title: i.item.title, owner: i.item.owner }))
      return dispatchOnce({
        type: 'ops_action', assignee: to, key: planTaskKey(i.period, i.item.title), title: t('opsTaskTitle', { p: i.period, s: i.item.title }), createdBy: ids.ops_pm, parent: ctx.taskId,
        payload: { period: i.period, item: i.item, detail: i.item.detail },
      })
    },
    summarize: (i) => t('sumAssignOps', { s: i.item.title }),
    nothingHappened: (r) => !!(r as { skipped?: string }).skipped,
  })

  core.registerAction<{ period: string }, PeriodReview>('review_period', { ownerType: null,
    run: async (i, ctx) => {
      const agentId = ctx.agentId
      const line = lineOf(agentId)
      const plan = (await store.getSetting(agentId, planKey(i.period)))?.value as unknown as PmPlan | undefined
      if (!plan) throw new Error(t('noPlan', { s: i.period }))
      const data = (await o.dataSummary?.(line, {}).catch(() => '')) ?? ''
      const raw = await callAi(agentId, `team:pm:review:${agentId}`,
        t('reviewSystem', { project: core.project.name, p: i.period }),
        t('reviewUser', { plan: JSON.stringify(plan.items.map((x) => ({ title: x.title, expected: x.expected }))), data: data || t('none') }))
      const r = parseReview(raw, { line, period: plan.period, date: plan.date }, plan.items.map((x) => x.title), data, now().toISOString(), locale)
      if (!r) throw new Error(t('badReview'))
      await store.setSetting(agentId, reviewKey(plan.period), toJson(r), agentId, ctx.taskId)
      return r
    },
    summarize: (i) => t('sumReview', { s: i.period }),
  })

  core.registerAction<Record<string, never>, { open: number; overdue: number; summary: string; warn: string | null }>('follow_up_tasks', { ownerType: null,
    run: async () => {
      const rows = await store.listTasks({ status: ['todo', 'doing'], notTypes: ['adhoc'], limit: 2000 })
      const late = rows.filter((r) => r.due_at && Date.parse(r.due_at) < now().getTime())
      const by = new Map<string, number>()
      for (const r of late) by.set(r.assignee, (by.get(r.assignee) ?? 0) + 1)
      const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
      const summary = t('followSummary', { open: rows.length, late: late.length, top: top.map(([a, n]) => `${a} ${n}`).join(listSep) })
      return { open: rows.length, overdue: late.length, summary, warn: late.length >= PM_OVERDUE_WARN ? t('overdueWarn', { n: late.length }) : null }
    },
    summarize: () => t('sumFollow'),
  })

  /** 資深產品經理：看兩位 PM 的 4 期、回顧、內容、撞期；有問題派 pm_adjust（同一天同一件只派一次） */
  core.registerAction<Record<string, never>, { issues: ReturnType<typeof findPmTeamIssues>; dispatched: number; summary: string }>('review_pm_team', { ownerType: null,
    run: async (_i, ctx) => {
      const ts = now().getTime()
      const lines: PmLine[] = []
      const contentProblems: Record<string, string[]> = {}
      for (const line of ['dev', 'ops'] as const) {
        const agentId = agentOf(line)
        if (!core.getRole(agentId)) continue
        const plans = await plansOf(agentId)
        const reviewed = new Set((await reviewsOf(agentId)).map((r) => r.period))
        const due = duePeriods(line === 'ops' ? 'week' : 'release', plans, reviewed, ts - 86_400_000, 5, o.cadence.releaseAt).map((p) => p.period)
        const expected = horizon(line)
        const exp = new Set(expected.map((e) => e.period))
        const checks = [...planChecks, ...((line === 'dev' ? o.planChecks?.dev : o.planChecks?.ops) ?? [])]
        contentProblems[agentId] = plans.filter((p) => exp.has(p.period)).flatMap((p) => checkPlan(p, checks, locale).map((x) => t('rvPeriod', { p: p.period, s: x })))
        lines.push({ agentId, label: line === 'dev' ? t('lineDev') : t('lineOps'), expected, plans, dueReviews: due, isOps: line === 'ops' })
      }
      const issues = findPmTeamIssues({ lines, releaseDates: o.cadence.horizon(ts).map((s) => s.date), releaseAt: o.cadence.releaseAt, contentProblems, locale })
      const today = ymdIn(tz, ts)
      let dispatched = 0
      for (const is of issues) {
        const key = `${today}|${is.pm}|${is.kind}`
        if ((await store.listTasks({ type: 'pm_adjust', refType: 'pm_adjust', refId: key, limit: 1 })).length) continue
        await core.createTask({ createdBy: ids.pm, assignee: is.pm, type: 'pm_adjust', title: t('adjustTitle', { s: is.text }).slice(0, 120), payload: { detail: is.text, kind: is.kind, by: ids.pm, parent_task: ctx.taskId }, ref: { type: 'pm_adjust', id: key }, dueHours: 48 })
        dispatched++
      }
      return { issues, dispatched, summary: issues.length ? t('teamIssues', { n: issues.length, d: dispatched }) : t('teamOk') }
    },
    summarize: () => t('sumTeam'),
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
    return { kind: 'done', summary: t('mergeSummary', { label, s: done.map((d) => d.summary).join(t('semiSep')).slice(0, 400), bad: bad.length }) }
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
        const p = await ctx.runAct(line === 'dev' ? 'plan_dev_roadmap' : 'plan_ops_week', { period: slot.period, date: slot.date, level: slot.level }, `${need === 'missing' ? t('needMissing') : need === 'stale' ? t('needStale') : t('needRefine')} ${slot.period}`)
        if (p.kind !== 'done') { steps.push(p); continue }
        plan = p.result as PmPlan
        steps.push({ kind: 'done', summary: t('planDone', { p: plan.period, theme: plan.theme, full: slot.level === 'full', n: plan.items.length }), actionId: p.actionId })
      }
      if (!plan || slot.level !== 'full' || plan.level !== 'full') continue
      for (const item of plan.items) {
        const input = { period: plan.period, date: plan.date, item }
        const action = line === 'dev' ? 'assign_dev_request' : 'assign_ops_task'
        if (item.spend > 0 || item.touches_customers) {
          const pkey = `proposed:${planTaskKey(plan.period, item.title)}`
          if (await store.getSetting(agentId, pkey)) continue // 一件只送一次
          const type = item.spend > 0 ? 'spend' : 'customer_rights'
          const cost = { n: item.spend, cur: core.project.currency }
          const sent = await ctx.escalate(t('escProposal', { p: plan.period, title: item.title, s: item.spend > 0 ? t('escSpend', cost) : t('escCustomers') }), type, { action, input }, {
            type, title: t('escProposal', { p: plan.period, title: item.title, s: item.spend > 0 ? t('escTitleSpend', cost) : t('escTitleCustomers') }).slice(0, 120),
            why: t('escWhy', { why: item.why, exp: item.expected }).slice(0, 600),
            effect: t('escEffect', { s: item.title }),
            scope: t('escScope', { p: plan.period, s: item.title }), revertible: false,
          })
          steps.push(sent)
          // 真的送出去（或已經有出路）才記「送過了」；被擋、要重試的下一場再送
          if (sent.kind !== 'retry' && sent.kind !== 'failed') await store.setSetting(agentId, pkey, { at: now().toISOString(), task: ctx.task.id }, agentId, ctx.task.id)
          continue
        }
        const r = await ctx.runAct(action, input, t('assignNote', { s: item.title }))
        if (!(r.kind === 'done' && (r.result as { skipped?: string } | undefined)?.skipped)) steps.push(r)
      }
    }
    // 到期的期末回顧
    const plans = await plansOf(agentId)
    const reviewed = new Set((await reviewsOf(agentId)).map((r) => r.period))
    for (const p of duePeriods(line === 'ops' ? 'week' : 'release', plans, reviewed, now().getTime(), undefined, o.cadence.releaseAt)) {
      steps.push(await ctx.runAct('review_period', { period: p.period }, t('sumReview', { s: p.period })))
    }
    return steps
  }

  const devDaily: Handler = async (ctx) => merge(await ensureHorizon(ctx, 'dev'), t('devDaily'))
  const opsDaily: Handler = async (ctx) => merge(await ensureHorizon(ctx, 'ops'), t('opsDaily'))
  inbox.registerHandler(`${ids.dev_pm}:dev_daily_review`, devDaily)
  inbox.registerHandler(`${ids.dev_pm}:dev_roadmap_plan`, devDaily)
  inbox.registerHandler(`${ids.ops_pm}:ops_daily_review`, opsDaily)
  inbox.registerHandler(`${ids.ops_pm}:ops_week_plan`, opsDaily)
  inbox.registerPmRefresher(ids.dev_pm, devDaily)
  inbox.registerPmRefresher(ids.ops_pm, opsDaily)
  inbox.registerHandler(`${ids.pm}:pm_daily_followup`, async (ctx) => {
    const steps = [await ctx.runAct('follow_up_tasks', {}, t('sumFollow')), await ctx.runAct('review_pm_team', {}, t('sumTeam'))]
    // 交叉審查（registerQuality 登記了 review_output、職位說明書也有這個動作才跑）：上級審開發 PM、運營 PM 的計畫內容
    if (ctx.role.tools.review_output && core.registry.getAction('review_output')) steps.push(await ctx.runAct('review_output', {}, t('reviewOutput')))
    return merge(steps, t('pmDaily'))
  })
  for (const name of ['plan_dev_roadmap', 'plan_ops_week', 'assign_dev_request', 'assign_ops_task', 'review_period', 'follow_up_tasks', 'review_pm_team'] as const) {
    inbox.registerToolSpec(name, { desc: t(`tool_${name}`), input: '{}', agents: [ids.pm, ids.dev_pm, ids.ops_pm] })
  }

  /** 排程每天叫一次：每位 PM 每天一張日常、週一另一張規劃（同一天不重開） */
  async function ensureDailyTasks(): Promise<string[]> {
    const ts = now().getTime()
    const day = ymdIn(tz, ts)
    const isMonday = mondayIn(tz, ts) === day
    const want: { agent: string; type: string; title: string }[] = [
      { agent: ids.pm, type: 'pm_daily_followup', title: t('dailyPm') },
      { agent: ids.dev_pm, type: 'dev_daily_review', title: t('dailyDev') },
      { agent: ids.ops_pm, type: 'ops_daily_review', title: t('dailyOps') },
      ...(isMonday ? [{ agent: ids.dev_pm, type: 'dev_roadmap_plan', title: t('weeklyDev') }, { agent: ids.ops_pm, type: 'ops_week_plan', title: t('weeklyOps') }] : []),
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
