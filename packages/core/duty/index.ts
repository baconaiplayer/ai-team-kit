/**
 * 職責框架：每一塊業務誰負責、排程有沒有在跑、停了誰處理。
 *
 *   const duty = createDutyWatch({ core, jobs: [...CORE_DUTY_JOBS, ...專案的], areas: [...CORE_DUTY_AREAS, ...專案的], reviews })
 *   await duty.logDutyRun('nightly_tests', 結果)          // 排程做完（出錯傳第三個參數）
 *   await duty.recordRun('backup', true, { files: 3 })     // 本機排程（launchd）做完寫 duty_job_runs（也可以打 ai-local duty_run）
 *   await duty.runDutyWatch()                              // 收件匣每小時叫一次
 *
 * - 排程結果記在負責人名下（recordWork；高頻的同一窗併一列、沒事不記；失敗一小時只留一筆、加次數）。
 * - 健康檢查：超過 maxGapHours 沒跑、最後一次失敗、近 24 小時有失敗 → 開 duty_job_alert 給負責人（doing，只追蹤、不給 AI 規劃器）；
 *   恢復自動結案；開超過 48 小時還沒恢復 → 另開 duty_job_fix 給技術長（一次）。
 * - 職責總表 DutyArea：每塊業務的負責人、協作者、怎麼運作、還要人做的事；狀態當下算（有人負責／負責人下班中／沒人負責／只有排程沒人看）。
 * - 例行檢查 DutyReview：沒有自動化的那幾塊，負責人每天／每週／每月開一張規則型任務看一次（ensureReviewTasks）。
 * 模組只帶核心那幾列（測試、PM、收件匣、本機開發、備份）；業務的列由專案自己加。不呼叫 AI。
 */
import type { AgentCore, RecordWorkResult } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import type { Json } from '../store/types'
import { mondayIn, windowStartIso, ymdIn, type RecordWindow } from '../time'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export interface DutyJob {
  key: string
  /** 職責總表的那一塊（DutyArea.id） */
  area: string
  owner: string
  /** 記在負責人哪個動作（要在他的職位說明書 tools） */
  action: string
  label: string
  /** 超過幾小時沒跑算停了 */
  maxGapHours: number
  window?: RecordWindow
  /** 沒事也記（每天、每週的排程） */
  alwaysLog?: boolean
  counts?: (r: unknown) => Record<string, number>
  render?: (t: Record<string, number>) => string
}

export type DutyStatus = 'ok' | 'off' | 'none' | 'cron_only'
export const DUTY_STATUS_LABEL: Record<DutyStatus, string> = { ok: '有人負責', off: '負責人下班中', none: '沒人負責', cron_only: '只有排程沒人看' }
export const DUTY_STATUS_LABEL_EN: Record<DutyStatus, string> = { ok: 'Covered', off: 'Owner is off duty', none: 'Nobody owns it', cron_only: 'Only a schedule, nobody watching' }
export const dutyStatusLabel = (s: DutyStatus, locale: Locale = 'zh-TW') => (locale === 'en' ? DUTY_STATUS_LABEL_EN : DUTY_STATUS_LABEL)[s]

export interface DutyArea {
  id: string
  group: string
  name: string
  owner: string | null
  helpers: string[]
  how: string
  /** 還要老闆或人手做的事；沒有寫空字串 */
  manual: string
  scheduled?: boolean
  suggest?: string
}

export interface DutyReview {
  agent: string
  type: string
  cadence: 'daily' | 'weekly' | 'monthly' | 'once'
  title: (label: string) => string
  when?: (now: number) => boolean
}

export type JobProblem = { key: string; owner: string; label: string; reason: 'stale' | 'failed' | 'errors' | 'never'; detail: string }

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

/** 核心那幾支排程（專案把自己的加在後面） */
export const CORE_DUTY_JOBS: DutyJob[] = [
  { key: 'inbox', area: 'ai_team', owner: 'coo', action: 'run_inbox', label: '收件匣巡查', maxGapHours: 2, window: 'hour', counts: (r) => ({ tasks: num((r as { tasks?: unknown })?.tasks) }), render: (t) => `收件匣處理 ${num(t.tasks)} 張任務` },
  { key: 'nightly_tests', area: 'testing', owner: 'qa_ops', action: 'qa_test', label: '夜間自動測試', maxGapHours: 26, alwaysLog: true, counts: (r) => ({ failed: num((r as { failed?: unknown })?.failed) }), render: (t) => (num(t.failed) ? `夜間測試 ${num(t.failed)} 項失敗` : '夜間測試全過') },
  { key: 'pm_daily', area: 'planning', owner: 'pm', action: 'follow_up_tasks', label: 'PM 每日規劃', maxGapHours: 26, alwaysLog: true, counts: (r) => ({ made: num((r as { made?: unknown })?.made) }), render: (t) => `開了 ${num(t.made)} 張 PM 每日任務` },
  { key: 'local_dev', area: 'development', owner: 'cto', action: 'dev_change', label: '本機開發工人', maxGapHours: 2, window: 'hour', counts: (r) => ({ done: num((r as { done?: unknown })?.done) }), render: (t) => `本機開發做完 ${num(t.done)} 張` },
  { key: 'backup', area: 'operations', owner: 'sre', action: 'backup', label: '每天備份', maxGapHours: 26, alwaysLog: true, counts: (r) => ({ files: num((r as { files?: unknown })?.files) }), render: (t) => `備份完成（${num(t.files)} 個檔）` },
  { key: 'content_audit', area: 'quality', owner: 'auditor', action: 'audit_content', label: '每週抽查公開內容', maxGapHours: 24 * 8, alwaysLog: true, counts: (r) => ({ opened: num((r as { opened?: unknown[] })?.opened?.length) }), render: (t) => `抽查公開內容，開了 ${num(t.opened)} 張修正單` },
  { key: 'memory_tidy', area: 'quality', owner: 'auditor', action: 'tidy_memory', label: '每週整理記憶', maxGapHours: 24 * 8, alwaysLog: true, counts: (r) => ({ merged: num((r as { merged?: unknown })?.merged) }), render: (t) => `整理員工記憶，合併 ${num(t.merged)} 則` },
]

export const CORE_DUTY_AREAS: DutyArea[] = [
  { id: 'ai_team', group: '管理與制度', name: 'AI 團隊收件匣', owner: 'coo', helpers: ['sre'], how: '每 15 分鐘巡查一次：逾期、失敗交營運長，缺工具交技術長', manual: '', scheduled: true },
  { id: 'testing', group: '技術與上線', name: '自動測試', owner: 'qa_ops', helpers: ['cto'], how: '推版與每天夜間跑測試，紅燈自動開修正單給技術長', manual: '', scheduled: true },
  { id: 'planning', group: '管理與制度', name: '產品規劃', owner: 'pm', helpers: ['dev_pm', 'ops_pm'], how: '每天補滿未來 4 期規劃、追逾期、期末回顧', manual: '', scheduled: true },
  { id: 'development', group: '技術與上線', name: '開發與補工具', owner: 'cto', helpers: ['dev_web', 'dev_api'], how: '缺工具與紅燈測試排進本機開發，用訂閱寫、本機 commit', manual: '推版由老闆說了算', scheduled: true },
  { id: 'quality', group: '管理與制度', name: '交叉審查與記憶整理', owner: 'auditor', helpers: ['pm'], how: 'PM 計畫由上級每天審、公開內容每週抽查，對不上的自動重寫（24 小時最多 2 次，用完交上級）；每週整理員工記憶', manual: '', scheduled: true },
  { id: 'operations', group: '技術與上線', name: '備份與監測', owner: 'sre', helpers: [], how: '每天備份到雲端硬碟、排程停了開單', manual: '', scheduled: true },
  { id: 'release', group: '技術與上線', name: '推版', owner: null, helpers: ['cto'], how: '老闆說推才推', manual: '老闆決定什麼時候推（刻意留給老闆）' },
  { id: 'owner_decisions', group: '管理與制度', name: '待確認的決定', owner: null, helpers: ['coo'], how: '只有錢和五種授權送老闆', manual: '老闆決定（刻意留給老闆）' },
]

/** 核心排程與職責總表的英文版（key、負責人、算法不變） */
const CORE_JOB_EN: Record<string, Pick<DutyJob, 'label' | 'render'>> = {
  inbox: { label: 'Inbox sweep', render: (t) => `Inbox handled ${num(t.tasks)} tasks` },
  nightly_tests: { label: 'Nightly tests', render: (t) => (num(t.failed) ? `Nightly tests: ${num(t.failed)} failed` : 'Nightly tests all passed') },
  pm_daily: { label: 'PM daily planning', render: (t) => `Opened ${num(t.made)} PM daily tasks` },
  local_dev: { label: 'Local dev worker', render: (t) => `Local dev finished ${num(t.done)} tasks` },
  backup: { label: 'Daily backup', render: (t) => `Backup done (${num(t.files)} files)` },
  content_audit: { label: 'Weekly public content audit', render: (t) => `Audited public content, opened ${num(t.opened)} fix tickets` },
  memory_tidy: { label: 'Weekly memory tidy-up', render: (t) => `Tidied agent memory, merged ${num(t.merged)} notes` },
}
const CORE_AREA_EN: Record<string, Pick<DutyArea, 'group' | 'name' | 'how' | 'manual'>> = {
  ai_team: { group: 'Management', name: 'AI team inbox', how: 'Swept every 15 minutes: overdue or failed tasks go to the COO, missing tools go to the CTO', manual: '' },
  testing: { group: 'Tech & release', name: 'Automated tests', how: 'Tests run on every push and nightly; a red result opens a fix ticket for the CTO', manual: '' },
  planning: { group: 'Management', name: 'Product planning', how: 'Fills the next 4 periods of plans every day, follows up on overdue work, reviews each period', manual: '' },
  development: { group: 'Tech & release', name: 'Development & tools', how: 'Missing tools and red tests are queued for the local dev worker, written on the subscription and committed locally', manual: 'The owner decides releases' },
  quality: { group: 'Management', name: 'Cross-review & memory tidy-up', how: 'Managers review PM plans daily and public content is audited weekly; mismatches are rewritten automatically (at most 2 times in 24 hours, then handed to the manager); agent memory is tidied weekly', manual: '' },
  operations: { group: 'Tech & release', name: 'Backup & monitoring', how: 'Daily backup to cloud drive; a stopped schedule opens a ticket', manual: '' },
  release: { group: 'Tech & release', name: 'Release', how: 'Release only when the owner says so', manual: 'The owner decides when to release (left to the owner on purpose)' },
  owner_decisions: { group: 'Management', name: 'Approvals', how: 'Only money and the five owner-authority kinds go to the owner', manual: 'The owner decides (left to the owner on purpose)' },
}

/** 照語言取核心排程 */
export function coreDutyJobs(locale: Locale = 'zh-TW'): DutyJob[] {
  return locale === 'en' ? CORE_DUTY_JOBS.map((j) => ({ ...j, ...(CORE_JOB_EN[j.key] ?? {}) })) : CORE_DUTY_JOBS
}
/** 照語言取核心職責總表 */
export function coreDutyAreas(locale: Locale = 'zh-TW'): DutyArea[] {
  return locale === 'en' ? CORE_DUTY_AREAS.map((a) => ({ ...a, ...(CORE_AREA_EN[a.id] ?? {}) })) : CORE_DUTY_AREAS
}

/** 健康判斷（純函式）：summary＝dutyRunSummary（每支排程最後一次＋近 24 小時失敗數） */
export function jobProblems(jobs: DutyJob[], summary: Record<string, { last_at: string; ok: boolean; error: string | null; fails: number }>, now = Date.now(), recordedFailures: Record<string, number> = {}, locale: Locale = 'zh-TW'): JobProblem[] {
  const t = tr(M, locale)
  const out: JobProblem[] = []
  for (const j of jobs) {
    const s = summary[j.key]
    const push = (reason: JobProblem['reason'], detail: string) => out.push({ key: j.key, owner: j.owner, label: j.label, reason, detail })
    const fails = (s?.fails ?? 0) + num(recordedFailures[j.key])
    if (!s && !num(recordedFailures[j.key])) { push('never', t('never')); continue }
    if (s && !s.ok) push('failed', t('lastFailed', { err: String(s.error ?? '').slice(0, 160) }))
    else if (s && now - Date.parse(s.last_at) > j.maxGapHours * 3600_000) push('stale', t('stale', { h: Math.round((now - Date.parse(s.last_at)) / 3600_000), max: j.maxGapHours }))
    else if (fails > 0) push('errors', t('errors', { n: fails }))
  }
  return out
}

/** 職責總表每一塊的狀態（純函式） */
export function dutyStatus(area: DutyArea, enabled: (agentId: string) => boolean, jobs: DutyJob[] = []): DutyStatus {
  if (!area.owner) return area.scheduled ? 'cron_only' : 'none'
  if (area.scheduled && jobs.length && !jobs.some((j) => j.area === area.id && j.owner === area.owner)) return 'cron_only'
  return enabled(area.owner) ? 'ok' : 'off'
}

/** 職責總表的設定錯誤：員工不存在、排程的負責人沒有那個動作、排程對不到任何一塊 */
export function dutyConfigProblems(core: Pick<AgentCore, 'getRole'>, jobs: DutyJob[], areas: DutyArea[], locale: Locale = 'zh-TW'): string[] {
  const t = tr(M, locale)
  const out: string[] = []
  const ids = new Set(areas.map((a) => a.id))
  for (const a of areas) {
    if (a.owner && !core.getRole(a.owner)) out.push(t('noOwner', { name: a.name, id: a.owner }))
    for (const h of a.helpers) if (!core.getRole(h)) out.push(t('noHelper', { name: a.name, id: h }))
  }
  for (const j of jobs) {
    const r = core.getRole(j.owner)
    if (!r) out.push(t('jobNoOwner', { name: j.label, id: j.owner }))
    else if (!r.tools[j.action]) out.push(t('jobNoTool', { name: j.label, id: j.owner, action: j.action }))
    if (!ids.has(j.area)) out.push(t('jobNoArea', { name: j.label, area: j.area }))
  }
  return out
}

export interface DutyWatchOptions {
  core: AgentCore
  jobs?: DutyJob[]
  areas?: DutyArea[]
  reviews?: DutyReview[]
  ids?: { sre?: string; cto?: string }
  now?: () => Date
}

export const ESCALATE_HOURS = 48

export function createDutyWatch(o: DutyWatchOptions) {
  const core = o.core
  const store = core.store
  const lang = core.project.locale
  const t = tr(M, lang)
  const jobs = o.jobs ?? coreDutyJobs(lang)
  const areas = o.areas ?? coreDutyAreas(lang)
  const byKey = new Map(jobs.map((j) => [j.key, j]))
  const SRE = o.ids?.sre ?? 'sre'
  const CTO = o.ids?.cto ?? 'cto'
  const now = o.now ?? (() => new Date())
  const iso = () => now().toISOString()

  /** 排程做完記在負責人名下 */
  async function logDutyRun(key: string, result: unknown, error?: unknown): Promise<RecordWorkResult | null> {
    const job = byKey.get(key)
    if (!job) return null
    try {
      if (error !== undefined && error !== null) {
        const msg = (error instanceof Error ? error.message : String(error)).slice(0, 200)
        const since = windowStartIso(core.project.timezone, 'hour', now().getTime())
        const prev = (await store.listActions({ agentId: job.owner, action: job.action, since })).reverse().find((a) => a.status === 'failed' && (a.result as { job?: string } | null)?.job === key)
        if (prev) {
          const fails = (Number((prev.result as { fails?: number }).fails) || 1) + 1
          await store.updateAction(prev.id, { summary: t('failedN', { label: job.label, n: fails, msg }).slice(0, 300), result: toJson({ job: key, error: msg, fails }) })
          return { status: 'aggregated', actionId: prev.id }
        }
        return await core.recordWork(job.owner, job.action, t('failed1', { label: job.label, msg }), { failed: true, result: { job: key, error: msg, fails: 1 } })
      }
      let counts: Record<string, number> = {}
      try { counts = job.counts?.(result) ?? {} } catch { counts = {} }
      const any = Object.values(counts).some((v) => num(v) > 0)
      if (!any && !job.alwaysLog) return null
      const render = job.render ?? (() => t('ran', { label: job.label }))
      if (job.window) return await core.recordWork(job.owner, job.action, '', { aggregate: { window: job.window, counts, render }, result: { job: key } })
      return await core.recordWork(job.owner, job.action, render(counts), { result: { job: key, ...counts } })
    } catch {
      return null
    }
  }

  /** 本機排程（launchd）、資料庫排程做完寫一列（收件匣下一場讀進來） */
  async function recordRun(job: string, ok: boolean, result?: Record<string, unknown>, error?: string) {
    return store.insertDutyRun({ job, ok, result: toJson(result ?? null), error: error ?? null, at: iso() })
  }

  async function runDutyWatch(): Promise<{ ingested: number; problems: JobProblem[]; opened: string[]; closed: string[]; escalated: string[] }> {
    const rep = { ingested: 0, problems: [] as JobProblem[], opened: [] as string[], closed: [] as string[], escalated: [] as string[] }
    const runs = await store.listUnloggedDutyRuns(300)
    for (const r of runs) await logDutyRun(r.job, r.result, r.ok ? undefined : (r.error || t('notDone')))
    await store.markDutyRunsLogged(runs.map((r) => r.id), iso())
    rep.ingested = runs.length

    const since = new Date(now().getTime() - 24 * 3600_000).toISOString()
    const summary = await store.dutyRunSummary(since)
    const failedActs = await store.listActions({ since })
    const recordedFailures: Record<string, number> = {}
    for (const a of failedActs) {
      const k = (a.result as { job?: string } | null)?.job
      if (a.status === 'failed' && k && !summary[k]) recordedFailures[k] = (recordedFailures[k] ?? 0) + (Number((a.result as { fails?: number }).fails) || 1)
    }
    rep.problems = jobProblems(jobs, summary, now().getTime(), recordedFailures, lang)
    const probs = new Map(rep.problems.map((p) => [p.key, p]))
    const open = await store.listTasks({ type: 'duty_job_alert', status: ['doing'], limit: 200 })
    for (const p of rep.problems) {
      const existing = open.find((t) => t.ref_id === p.key)
      if (existing) {
        await store.updateTask(existing.id, { payload: toJson({ ...((existing.payload as object) ?? {}), reason: p.reason, detail: p.detail, checked_at: iso() }), last_error: p.detail.slice(0, 500) })
        continue
      }
      if (!core.getRole(p.owner)) continue
      const { id } = await core.createTask({ createdBy: SRE, assignee: p.owner, type: 'duty_job_alert', start: true, dueHours: 24, title: t('alertTitle', { label: p.label, detail: p.detail.slice(0, 60) }), payload: { job: p.key, reason: p.reason, detail: p.detail, checked_at: iso() }, ref: { type: 'duty_job', id: p.key } })
      rep.opened.push(id)
    }
    for (const task of open) {
      const key = String(task.ref_id)
      if (!probs.has(key)) {
        await store.updateTask(task.id, { status: 'done', finished_at: iso(), result: toJson({ summary: t('recovered') }) })
        rep.closed.push(task.id)
        for (const fix of await store.listTasks({ type: 'duty_job_fix', status: ['todo', 'doing'], parentTaskId: task.id })) {
          await store.updateTask(fix.id, { status: 'done', finished_at: iso(), result: toJson({ summary: t('recovered') }) })
        }
        continue
      }
      const age = now().getTime() - Date.parse(task.created_at)
      if (age > ESCALATE_HOURS * 3600_000 && !(task.payload as { escalated?: string } | null)?.escalated && core.getRole(CTO)) {
        const p = probs.get(key)!
        const { id } = await core.createTask({ createdBy: task.assignee, assignee: CTO, type: 'duty_job_fix', parentTaskId: task.id, title: t('fixTitle', { label: p.label }), payload: { job: key, reason: p.reason, detail: p.detail, owner: task.assignee }, ref: { type: 'duty_job', id: key } })
        await store.updateTask(task.id, { payload: toJson({ ...((task.payload as object) ?? {}), escalated: id }) })
        rep.escalated.push(id)
      }
    }
    return rep
  }

  /** 職責總表（畫面用）：每一塊＋當下狀態 */
  async function dutyTable() {
    const enabled = new Map<string, boolean>()
    for (const a of areas) if (a.owner && !enabled.has(a.owner)) { const r = core.getRole(a.owner); enabled.set(a.owner, r ? await core.isAgentEnabled(r) : false) }
    return areas.map((a) => {
      const status = dutyStatus(a, (id) => enabled.get(id) ?? false, jobs)
      return { ...a, status, statusLabel: dutyStatusLabel(status, lang) }
    })
  }

  /** 例行檢查：這期還沒開就開（員工開關關著不開，免得堆單）。回開了幾張 */
  async function ensureReviewTasks(): Promise<string[]> {
    const ms = now().getTime()
    const tz = core.project.timezone
    const day = ymdIn(tz, ms)
    const made: string[] = []
    for (const r of o.reviews ?? []) {
      if (r.when && !r.when(ms)) continue
      const role = core.getRole(r.agent)
      if (!role || !(await core.isAgentEnabled(role))) continue
      const period = r.cadence === 'daily' ? day : r.cadence === 'weekly' ? mondayIn(tz, ms) : r.cadence === 'monthly' ? day.slice(0, 7) : 'once'
      if (r.cadence === 'weekly' && mondayIn(tz, ms) !== day) continue
      const key = `${r.type}|${period}`
      if ((await store.listTasks({ refType: 'duty_review', refId: key, limit: 1 })).length) continue
      const { id } = await core.createTask({ createdBy: SRE, assignee: r.agent, type: r.type, title: r.title(period), ref: { type: 'duty_review', id: key } })
      made.push(id)
    }
    return made
  }

  return { logDutyRun, recordRun, runDutyWatch, dutyTable, ensureReviewTasks, configProblems: () => dutyConfigProblems(core, jobs, areas, lang), jobs, areas }
}

export type DutyWatch = ReturnType<typeof createDutyWatch>
export type { Json }
