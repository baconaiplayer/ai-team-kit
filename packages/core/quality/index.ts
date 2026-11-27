/**
 * 交叉審查與自動修正：
 *
 *   const q = registerQuality({ inbox, checker, sources: [專案的公開內容來源…] })
 *   await q.reviewPmPlans()       // 資深產品經理每天：審開發 PM、運營 PM 的計畫（上級審），對不上的派 pm_adjust
 *   await q.auditPublicContent()  // 內部稽核每週：抽查所有公開內容，對不上的派 content_fix 給負責人
 *
 * 修正：pm_adjust／content_fix 帶 payload.quality 的交給收件匣的規則型處理器——照問題重寫（PM 計畫叫 plan_* 帶 note；
 *   其他照專案註冊的 fixer）→ 重新讀出來再檢查 → 過了結案；沒過還能試就下一場再試；**同一件 24 小時最多自動試 2 次**，
 *   用完記原因、開一張 quality_escalation 給那位員工的上級。次數記在 agent_settings（auditor／quality_fix:<對象>）。
 * 檢查一律走 checkOutput（決定紀錄的 check＋專案註冊的事實檢查）。不呼叫 AI 檢查；重寫才叫那位員工的 AI。
 */
import { toJson } from '../agentCore/core'
import type { Inbox } from '../inbox/inbox'
import type { Handler, OutputChecker, StepOutcome } from '../inbox/types'
import { checkPlan, DEFAULT_PLAN_CHECKS, planKey, type PlanCheck, type PmPlan } from '../pm/plans'
import { ymdIn } from '../time'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

/** 有 project 就用專案語言 */
const localeOf = (core: unknown): Locale => ((core as { project?: { locale?: Locale } } | null)?.project?.locale === 'en' ? 'en' : 'zh-TW')

export const FIX_MAX_TRIES = 2
export const FIX_WINDOW_MS = 24 * 3600_000

export function triesLeft(stamps: string[], now = Date.now()): number {
  return Math.max(0, FIX_MAX_TRIES - stamps.filter((t) => now - Date.parse(t) < FIX_WINDOW_MS).length)
}
export function addTry(stamps: string[], now = Date.now()): string[] {
  return [...stamps.filter((t) => now - Date.parse(t) < FIX_WINDOW_MS), new Date(now).toISOString()]
}

/** 要修的對象：target＝種類（dev_plan、ops_plan、專案自己的 announcement…）、key＝期別或 id */
export interface QualityTarget { target: string; key: string; date?: string; level?: 'full' | 'rough' }
export const fixKey = (t: QualityTarget) => `${t.target}:${t.key}`

/** 一件公開內容（稽核抽查用） */
export interface ContentItem { owner: string; kind: string; texts: string[]; target: QualityTarget; label: string }
export type ContentSource = () => Promise<ContentItem[]>

/** 專案註冊的修正方法：照 note 重寫那一件（回出路）；recheck 讀出改完的那件文字 */
export interface QualityFixer {
  fix: (ctx: Parameters<Handler>[0], target: QualityTarget, note: string) => Promise<StepOutcome>
  recheck: (target: QualityTarget) => Promise<{ texts: string[]; kind: string; owner: string } | null>
}

export interface QualityOptions {
  inbox: Inbox
  checker?: OutputChecker
  sources?: ContentSource[]
  fixers?: Record<string, QualityFixer>
  planChecks?: { dev?: PlanCheck[]; ops?: PlanCheck[] }
  ids?: { pm?: string; dev_pm?: string; ops_pm?: string; auditor?: string }
  /** 有給就登記 tidy_memory（內部稽核每週整理所有員工的記憶；writeLesson 把通用的寫進 docs/lessons/） */
  memory?: { tidy: (agentId: string, o?: { cap?: number }) => Promise<{ merged: number; archived: number; lessons: { file: string; content: string }[] }> }
  writeLesson?: (file: string, content: string) => Promise<void> | void
  /** 沒有固定重寫動作的對象（站內公告、活動頁…）→ 能改字的工具名；員工看不到這個工具就先請技術長補，補好任務回來接著做 */
  textEditTools?: Record<string, string>
  now?: () => Date
}

/** 退回重寫時帶的那段話 */
export const retryNote = (problems: string[], locale: Locale = 'zh-TW') => tr(M, locale)('retryNote', { list: problems.slice(0, 8).map((p, i) => `${i + 1}. ${p}`).join(' ') })

/** 記在員工名下：品質檢查擋了幾次（同一小時併一列、不推通知）。fixed＝重寫一次就過了；blocked＝還是錯、沒發／沒存 */
export async function logQualityBlock(core: Pick<import('../agentCore/core').AgentCore, 'recordWork'>, agentId: string, kind: string, problems: string[], outcome: 'fixed' | 'blocked', locale: Locale = localeOf(core)): Promise<void> {
  if (!problems.length) return
  const t = tr(M, locale)
  await core.recordWork(agentId, 'quality_block', t('blockLog', { fixed: outcome === 'fixed', list: problems.slice(0, 3).join(t('sep')) }).slice(0, 200), {
    aggregate: { window: 'hour', counts: { [outcome]: 1 }, render: (c) => t('blockAgg', { fixed: c.fixed ?? 0, blocked: c.blocked ?? 0 }) },
    result: { kind, problems: problems.slice(0, 6) },
  }).catch(() => undefined)
}

/**
 * AI 產出的通用流程：檢查 → 沒過帶「退回：…」重寫一次 → 再檢查。regenerate 回 null＝重寫不了。
 * 回 { ok, value, problems }（ok＝最後那份過了）；擋了幾次記在員工名下。
 */
export async function checkWithRetry<T>(o: {
  core: Pick<import('../agentCore/core').AgentCore, 'recordWork'>
  checker: OutputChecker
  agentId: string
  kind: string
  value: T
  textsOf: (v: T) => (string | null | undefined)[]
  regenerate: (note: string, problems: string[]) => Promise<T | null>
  /** 退回那段話的語言（預設看 core.project.locale） */
  locale?: Locale
}): Promise<{ ok: boolean; value: T; problems: string[]; retried: boolean }> {
  const check = async (v: T) => (await o.checker.check({ text: o.textsOf(v).filter(Boolean).join('\n'), kind: o.kind, agentId: o.agentId })).problems
  const first = await check(o.value)
  if (!first.length) return { ok: true, value: o.value, problems: [], retried: false }
  let again: T | null = null
  try { again = await o.regenerate(retryNote(first, o.locale ?? localeOf(o.core)), first) } catch { again = null }
  if (again != null) {
    const second = await check(again)
    if (!second.length) { await logQualityBlock(o.core, o.agentId, o.kind, first, 'fixed'); return { ok: true, value: again, problems: [], retried: true } }
    await logQualityBlock(o.core, o.agentId, o.kind, second, 'blocked')
    return { ok: false, value: again, problems: second, retried: true }
  }
  await logQualityBlock(o.core, o.agentId, o.kind, first, 'blocked')
  return { ok: false, value: o.value, problems: first, retried: false }
}

export const planTexts = (p: PmPlan) => [p.theme, ...p.goals, ...p.items.flatMap((i) => [i.title, i.detail, i.expected]), ...p.ideas.map((i) => i.title)].filter(Boolean)

export function registerQuality(o: QualityOptions) {
  const inbox = o.inbox
  const core = inbox.core
  const store = core.store
  const now = o.now ?? (() => new Date())
  const lang = core.project.locale
  const t = tr(M, lang)
  const sep = t('sep')
  const ids = { pm: o.ids?.pm ?? 'pm', dev_pm: o.ids?.dev_pm ?? 'dev_pm', ops_pm: o.ids?.ops_pm ?? 'ops_pm', auditor: o.ids?.auditor ?? 'auditor' }

  async function problemsOf(texts: string[], kind: string, agentId: string): Promise<string[]> {
    if (!o.checker) return []
    return (await o.checker.check({ text: texts.join('\n'), kind, agentId })).problems
  }

  async function planProblems(line: 'dev' | 'ops', plan: PmPlan): Promise<string[]> {
    const agentId = line === 'dev' ? ids.dev_pm : ids.ops_pm
    return [...checkPlan(plan, [...DEFAULT_PLAN_CHECKS, ...((line === 'dev' ? o.planChecks?.dev : o.planChecks?.ops) ?? [])]), ...(await problemsOf(planTexts(plan), 'pm_plan', agentId))]
  }

  /** 開一張修正單（同一件同一天一張） */
  async function openFix(type: 'pm_adjust' | 'content_fix', owner: string, target: QualityTarget, problems: string[], by: string, label: string): Promise<string | null> {
    const key = `${ymdIn(core.project.timezone, now().getTime())}|${fixKey(target)}`
    if ((await store.listTasks({ type, refType: type, refId: key, limit: 1 })).length) return null
    if (!core.getRole(owner)) return null
    const { id } = await core.createTask({ createdBy: by, assignee: owner, type, title: t('fixTitle', { label, n: problems.length }).slice(0, 120), payload: { quality: { ...target, problems }, detail: problems.join(sep) }, ref: { type, id: key }, dueHours: 24 })
    return id
  }

  /** 上級審 PM 的計畫（資深產品經理每天） */
  async function reviewPmPlans(): Promise<{ checked: number; opened: string[] }> {
    const opened: string[] = []
    let checked = 0
    for (const line of ['dev', 'ops'] as const) {
      const agentId = line === 'dev' ? ids.dev_pm : ids.ops_pm
      for (const s of await store.listSettings(agentId, 'plan:')) {
        const plan = s.value as unknown as PmPlan
        if (!plan?.period) continue
        checked++
        const p = await planProblems(line, plan)
        if (!p.length) continue
        const id = await openFix('pm_adjust', agentId, { target: `${line}_plan`, key: plan.period, date: plan.date, level: plan.level }, p, ids.pm, t('planLabel', { dev: line === 'dev', period: plan.period }))
        if (id) opened.push(id)
      }
    }
    return { checked, opened }
  }

  /** 內部稽核每週：抽查所有公開內容 */
  async function auditPublicContent(): Promise<{ checked: number; opened: string[] }> {
    const opened: string[] = []
    let checked = 0
    for (const src of o.sources ?? []) {
      for (const item of await src().catch(() => [] as ContentItem[])) {
        checked++
        const p = await problemsOf(item.texts, item.kind, item.owner)
        if (!p.length) continue
        const id = await openFix('content_fix', item.owner, item.target, p, ids.auditor, item.label)
        if (id) opened.push(id)
      }
    }
    return { checked, opened }
  }

  const planFixer = (line: 'dev' | 'ops'): QualityFixer => ({
    fix: (ctx, t, note) => ctx.runAct(line === 'dev' ? 'plan_dev_roadmap' : 'plan_ops_week', { period: t.key, date: t.date, level: t.level ?? 'full', note }, tr(M, lang)('rewritePlan', { key: t.key })),
    recheck: async (t) => {
      const agentId = line === 'dev' ? ids.dev_pm : ids.ops_pm
      const plan = (await store.getSetting(agentId, planKey(t.key)))?.value as unknown as PmPlan | undefined
      if (!plan) return null
      const p = await planProblems(line, plan)
      return { texts: planTexts(plan), kind: 'pm_plan', owner: agentId, ...(p.length ? { problems: p } : {}) } as { texts: string[]; kind: string; owner: string }
    },
  })
  const fixers: Record<string, QualityFixer> = { dev_plan: planFixer('dev'), ops_plan: planFixer('ops'), ...(o.fixers ?? {}) }

  /** 修正單的處理器：重寫 → 重查 → 過了結案；沒過能試就下一場；用完交上級 */
  const fixHandler: Handler = async (ctx) => {
    const q = (ctx.task.payload as { quality?: QualityTarget & { problems?: string[] } } | null)?.quality
    if (!q) return { kind: 'failed', error: t('noContent') }
    const target: QualityTarget = { target: q.target, key: q.key, date: q.date, level: q.level }
    const sKey = `quality_fix:${fixKey(target)}`
    const stamps = (((await store.getSetting(ids.auditor, sKey))?.value as string[] | undefined) ?? [])
    const note = (q.problems ?? []).join(sep)
    if (triesLeft(stamps, now().getTime()) <= 0) {
      const boss = ctx.role.reportsTo && core.getRole(ctx.role.reportsTo) ? ctx.role.reportsTo : null
      if (boss) await core.createTask({ createdBy: ctx.role.id, assignee: boss, type: 'quality_escalation', title: t('escTitle', { n: FIX_MAX_TRIES, title: ctx.task.title }).slice(0, 120), payload: { quality: q, from: ctx.role.id }, parentTaskId: ctx.task.id })
      return { kind: 'done', summary: t('escSummary', { n: FIX_MAX_TRIES, boss: boss ? core.getRole(boss)?.title ?? boss : null, note: note.slice(0, 200) }), result: { escalated: !!boss } }
    }
    const fixer = fixers[target.target]
    const problemsNow = async () => {
      const r = fixer ? await fixer.recheck(target) : null
      return r ? ((r as { problems?: string[] }).problems ?? (await problemsOf(r.texts, r.kind, r.owner))) : null
    }
    // 先看現在還有沒有問題（可能別人已經改好了），沒有就直接結案、不花一次重試
    const before = fixer ? await problemsNow() : null
    if (before && !before.length) return { kind: 'done', summary: t('alreadyOk', target) }
    await store.setSetting(ids.auditor, sKey, toJson(addTry(stamps, now().getTime())), ctx.role.id, ctx.task.id)
    let out: Awaited<ReturnType<Handler>>
    if (fixer) out = await fixer.fix(ctx, target, before?.length ? before.join(sep) : note)
    else {
      const tool = o.textEditTools?.[target.target]
      if (tool && !ctx.role.tools[tool]) {
        return ctx.runAct('request_tool', { tool, kind: 'code', need: t('needTool', { role: ctx.role.title, target: target.target, key: target.key, note: note.slice(0, 300) }) }, t('needToolSummary', { tool }))
      }
      out = await ctx.plan(t('planPrompt', { tool, target: target.target, key: target.key, retry: retryNote(q.problems ?? [], lang) }))
    }
    if (out.kind !== 'done') return out
    const after = fixer ? await problemsNow() : null
    const left = after ?? []
    if (!left.length) { if (fixer) await logQualityBlock(core, ctx.role.id, target.target, q.problems ?? [], 'fixed', lang); return { kind: 'done', summary: t('fixedOk', target) } }
    await store.updateTask(ctx.task.id, { payload: toJson({ ...(ctx.task.payload ?? {}), quality: { ...q, problems: left } }) })
    return { kind: 'retry', error: t('stillBad', { list: left.join(sep).slice(0, 300) }) }
  }
  inbox.registerQualityFixer(fixHandler)

  // 排程的手：資深產品經理審計畫、內部稽核抽查與整理記憶（員工的職位說明書要有這些動作才叫得到）
  core.registerAction('review_output', { ownerType: null, run: async () => reviewPmPlans() })
  core.registerAction('audit_content', { ownerType: null, run: async () => auditPublicContent() })
  if (o.memory) {
    const mem = o.memory
    core.registerAction('tidy_memory', { ownerType: null,
      run: async () => {
        let merged = 0, archived = 0, lessons = 0
        for (const r of core.allRoles()) {
          const tidied = await mem.tidy(r.id)
          merged += tidied.merged; archived += tidied.archived
          for (const l of tidied.lessons) { await o.writeLesson?.(l.file, l.content); lessons++ }
        }
        return { merged, archived, lessons }
      },
    })
  }

  return { reviewPmPlans, auditPublicContent, planProblems, fixHandler }
}

export type Quality = ReturnType<typeof registerQuality>
