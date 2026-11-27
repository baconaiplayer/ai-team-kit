/**
 * 自動測試接進 AI 團隊：CI 開始、結束各打一次 ci-report（範本 templates/api/ci-report.route.ts）。
 *
 *   開始 → ci_runs 一列 running＋後台測試員（qa_ops）一張 ci_run 任務「跑測試中」
 *   結束 → 結果寫回、測試員那張結案（全過／N 項失敗）
 *          有失敗 → 派 ci_fix 給技術長：同一條分支已經有還沒修好的就併進去（更新標題與失敗清單），不重複派；
 *                   預設進收件匣（todo）→ ci_fix 處理器排進技術長的本機開發（訂閱修）→ 修好推上去、CI 轉綠
 *          全過   → 同一條分支還開著的 ci_fix 自動結案「測試轉綠」
 * 每一步記在員工名下（recordWork：qa_ops qa_test、cto dev_change；職位說明書沒列就不記、不丟錯）。
 */
import { secretMatches } from '../secret'
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import type { CiRunRow } from '../store/types'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export type JobResult = 'success' | 'failure' | 'cancelled' | 'skipped' | string

const OK_RESULTS = new Set(['success', 'skipped'])

/**
 * 一次 CI 的結論：至少一項 success、其他都是 success／skipped 才算過；有 cancelled（其他都正常）算被取代；
 * 其他一律算失敗——timed_out、startup_failure、認不得的字、空的結果都不能當成過（自動推版看這個）。
 */
export function ciConclusion(results: Record<string, JobResult>): 'passed' | 'failed' | 'cancelled' {
  const vals = Object.values(results ?? {})
  if (vals.some((r) => !OK_RESULTS.has(r) && r !== 'cancelled')) return 'failed'
  if (vals.includes('cancelled')) return 'cancelled'
  return vals.includes('success') ? 'passed' : 'failed'
}

export interface CiStart { run_id: number; attempt?: number; branch: string; sha: string; event: string; commit_title?: string; run_url?: string }
export interface CiFinish { run_id: number; branch: string; sha: string; event: string; results: Record<string, JobResult>; failed_tests?: string[]; run_url?: string; commit_title?: string }

export interface CiReporterOptions {
  core: AgentCore
  ids?: { qa?: string; cto?: string }
  /** inbox＝ci_fix 開成 todo 給收件匣（本機開發去修）｜tracking＝開成 doing 只追蹤（人在對話裡修） */
  fixMode?: 'inbox' | 'tracking'
  /** 正式分支（失敗時緊急）；預設 main */
  mainBranch?: string
  now?: () => Date
}

export const branchLabel = (b: string, main = 'main', locale: Locale = 'zh-TW') => (b === main ? tr(M, locale)('prod') : b)
export const triggerLabel = (event: string, branch: string, main = 'main', locale: Locale = 'zh-TW') => {
  const t = tr(M, locale)
  return event === 'smoke' ? t('smoke', { branch }) : event === 'schedule' ? t('nightly') : t('auto', { branch: branchLabel(branch, main, locale) })
}

export function createCiReporter(o: CiReporterOptions) {
  const core = o.core
  const store = core.store
  const QA = o.ids?.qa ?? 'qa_ops'
  const CTO = o.ids?.cto ?? 'cto'
  const MAIN = o.mainBranch ?? 'main'
  const now = o.now ?? (() => new Date())
  const iso = () => now().toISOString()
  const lang = core.project.locale
  const t = tr(M, lang)

  async function ensureRunTask(p: CiStart): Promise<string | null> {
    const existing = await store.getCiRun(p.run_id)
    if (existing?.qa_task_id) return existing.qa_task_id
    if (!core.getRole(QA)) return null
    const label = triggerLabel(p.event, p.branch, MAIN, lang)
    const { id } = await core.createTask({ createdBy: QA, assignee: QA, type: 'ci_run', title: t('runTitle', { label, sha: p.sha.slice(0, 7) }), ref: { type: 'ci_run', id: String(p.run_id) }, payload: { branch: p.branch, event: p.event, run_url: p.run_url ?? null }, start: true })
    await core.recordWork(QA, 'qa_test', t('started', { label }), { taskId: id })
    return id
  }

  async function ciStart(p: CiStart): Promise<{ ok: true; task_id: string | null }> {
    const taskId = await ensureRunTask(p)
    await store.upsertCiRun({
      run_id: p.run_id, attempt: p.attempt ?? 1, branch: p.branch, sha: p.sha, event: p.event,
      commit_title: (p.commit_title ?? '').split('\n')[0].slice(0, 200) || null, run_url: p.run_url ?? null,
      status: 'running', started_at: iso(), finished_at: null, qa_task_id: taskId,
    })
    return { ok: true, task_id: taskId }
  }

  async function ciFinish(p: CiFinish): Promise<{ ok: true; status: CiRunRow['status']; cto_task_id: string | null }> {
    if (!(await store.getCiRun(p.run_id))) await ciStart({ run_id: p.run_id, branch: p.branch, sha: p.sha, event: p.event, run_url: p.run_url, commit_title: p.commit_title })
    const run = await store.getCiRun(p.run_id)
    const status = ciConclusion(p.results)
    const failed = status === 'failed'
    const tests = (p.failed_tests ?? []).map((s) => String(s).slice(0, 200)).filter(Boolean).slice(0, 50)
    const bad = Object.entries(p.results).filter(([, r]) => !OK_RESULTS.has(r) && r !== 'cancelled')
    const failedList = tests.length
      ? tests
      : bad.length
        ? bad.map(([g, r]) => (r === 'failure' ? t('noDetail', { g }) : t('notSuccess', { g, r })))
        : [t('noResults')]
    const n = failed ? failedList.length : 0
    const label = triggerLabel(p.event, p.branch, MAIN, lang)
    await store.updateCiRun(p.run_id, { status, results: p.results, failed_tests: failed ? failedList : [], failed_count: n, finished_at: iso() })

    const summary = status === 'passed' ? t('passed', { label }) : status === 'cancelled' ? t('cancelled', { label }) : t('failed', { label, n })
    if (run?.qa_task_id) {
      await core.recordWork(QA, 'qa_test', summary, { taskId: run.qa_task_id, failed: status === 'failed' })
      await store.updateTask(run.qa_task_id, { status: 'done', finished_at: iso(), result: toJson({ summary }) })
    }

    let ctoTask: string | null = null
    const open = (await store.listTasks({ assignee: CTO, type: 'ci_fix', status: ['todo', 'doing'], payloadContains: { branch: p.branch }, order: 'created_desc', limit: 1 }))[0] ?? null
    if (status === 'failed') {
      const title = t('fixTitle', { branch: branchLabel(p.branch, MAIN, lang), n })
      const payload = { branch: p.branch, run_id: p.run_id, run_url: p.run_url ?? run?.run_url ?? null, failed_tests: failedList }
      if (open) {
        ctoTask = open.id
        await store.updateTask(open.id, { title, ref_id: String(p.run_id), payload: toJson({ ...((open.payload as object) ?? {}), ...payload }) })
      } else if (core.getRole(CTO)) {
        const task = await core.createTask({
          createdBy: QA, assignee: CTO, type: 'ci_fix', title, ref: { type: 'ci_run', id: String(p.run_id) }, payload,
          priority: p.branch === MAIN ? 'urgent' : 'normal', start: o.fixMode === 'tracking',
        })
        ctoTask = task.id
        await core.recordWork(CTO, 'dev_change', t('received', { title }), { taskId: task.id })
      }
    } else if (status === 'passed' && open && p.run_id >= Number((open.payload as { run_id?: unknown } | null)?.run_id ?? 0)) {
      // 只有比那次紅燈新的綠燈才結案（舊的 run 晚到不算）
      ctoTask = open.id
      const done = t('green', { branch: branchLabel(p.branch, MAIN, lang) })
      await core.recordWork(CTO, 'dev_change', done, { taskId: open.id })
      await store.updateTask(open.id, { status: 'done', blocked_on: null, finished_at: iso(), result: toJson({ summary: done }) })
    }
    if (ctoTask) await store.updateCiRun(p.run_id, { cto_task_id: ctoTask })
    return { ok: true, status, cto_task_id: ctoTask }
  }

  /** 早報用：最近 26 小時的夜間巡檢有失敗回一行；全過或沒跑回 null */
  async function lastNightlyProblem(): Promise<string | null> {
    const r = await store.latestCiRun('schedule', new Date(now().getTime() - 26 * 3600_000).toISOString())
    if (!r || r.status !== 'failed') return null
    return t('nightlyProblem', { n: r.failed_count })
  }

  return { ciStart, ciFinish, lastNightlyProblem, locale: lang }
}

export type CiReporter = ReturnType<typeof createCiReporter>

/** ci-report 的處理函數（框架無關）：{ phase:'start'|'finish', ...欄位 }，x-cron-secret 驗證 */
export async function handleCiReport(req: { headers: Record<string, string | undefined> | { get(n: string): string | null }; body: unknown }, d: { reporter: CiReporter; secret: string | undefined }) {
  const get = (k: string) => (typeof (req.headers as { get?: unknown }).get === 'function' ? (req.headers as { get(n: string): string | null }).get(k) : (req.headers as Record<string, string | undefined>)[k] ?? null)
  if (!secretMatches(get('x-cron-secret'), d.secret)) return { status: 401, body: { error: 'Unauthorized' } }
  const b = (req.body ?? {}) as Record<string, unknown>
  const t = tr(M, d.reporter.locale ?? 'zh-TW')
  const runId = Number(b.run_id)
  if (!Number.isFinite(runId) || !b.branch || !b.sha || !b.event) return { status: 400, body: { error: t('needFields') } }
  const base = { run_id: runId, branch: String(b.branch), sha: String(b.sha), event: String(b.event), run_url: b.run_url ? String(b.run_url) : undefined, commit_title: b.commit_title ? String(b.commit_title) : undefined }
  if (b.phase === 'start') return { status: 200, body: await d.reporter.ciStart({ ...base, attempt: Number(b.attempt) || 1 }) }
  if (b.phase === 'finish') {
    const results = b.results && typeof b.results === 'object' ? (b.results as Record<string, string>) : {}
    const failed = Array.isArray(b.failed_tests) ? b.failed_tests.map(String) : []
    return { status: 200, body: await d.reporter.ciFinish({ ...base, results, failed_tests: failed }) }
  }
  return { status: 400, body: { error: t('badPhase') } }
}
