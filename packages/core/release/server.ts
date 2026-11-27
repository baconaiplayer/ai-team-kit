/**
 * 網站固定上線日＋自動推版：資料庫那一側（規則在 ./rules.ts）。給專案的 /api/cron/site-release 用（工作主機的 npx ai-team-kit worker release 打它）：
 *   status ：今天是不是上線日、未來 4 期、現在該跑哪一種（release／makeup／hotfix）
 *   plan   ：工人送來 main..dev 每個 commit（檔案、change-risk、任務標記）→ 讀任務、CI、冒煙測、設計審查、離峰 → decideRelease
 *   report ：推完（或沒推）回報 → 寫上線紀錄（agent_settings 開發 PM／release:<版本>）、沒上的延到下一期（排程與任務一起改、寫原因）、
 *            高風險的上線後發通報、記在開發 PM 名下
 *   rollbacks：專案的部署盯盤說退版了 → 那期標「已退回」、開退版單給技術長（找原因、加測試、修好）、開補上線窗；同一件退兩次重新檢討、三次暫停
 * 部署是注入的接頭（Deployer）：kit 不綁任何雲；Instant Rollback 之後要 promote 的雲在 promote 裡做。
 * 不建待確認、不推 LINE；通知只在辦公室（recordWork）、工作排程與通報（高風險上線）。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import { featureFlagOn } from '../flags'
import { secretMatches } from '../secret'
import type { OwnerAlerts } from '../alerts'
import { planKey } from '../pm/plans'
import type { TaskRow } from '../store/types'
import { ymdIn } from '../time'
import { tr } from '../i18n'
import { M } from './messages'
import { actualStatus, periodsFrom, reconcileRoadmap, parseRoadmap, renderRoadmap, replaceRoadmap, type RoadmapDiff } from './roadmap'
import {
  SITE_AUTO_RELEASE_FLAG, applyDefer, liveSha, createReleaseRules, makeupDue, normTitle, onRollback, rollbackHits, versionOfDate,
  type PlanLike, type RelCommit, type RelTask, type ReleaseConfig, type ReleaseMode, type ReleasePlan, type ReleaseRecord,
} from './rules'

/** 部署接頭：push＝把這個 sha 推上正式站（多數專案由工人 git push，這裡可以不實作）；promote＝退版後要手動指回新版的雲 */
export interface Deployer {
  push?(sha: string): Promise<{ ok: boolean; error?: string }>
  promote?(sha: string): Promise<{ ok: boolean; promoted?: string[]; error?: string }>
}

export interface SiteReleaseOptions {
  core: AgentCore
  config: ReleaseConfig
  alerts?: OwnerAlerts
  deployer?: Deployer
  /** 上線紀錄與排程放在誰名下，預設 dev_pm；技術長預設 cto */
  ids?: { dev_pm?: string; cto?: string; pm?: string }
  /** 有畫面的項目設計主管審過了沒（預設看任務 result.design_approved） */
  designApproved?: (t: TaskRow) => boolean | Promise<boolean>
  /** 一天裡最安靜的小時（專案用造訪量算；沒給只看 offPeakHours） */
  quietHour?: () => Promise<number | null>
  now?: () => Date
}

export function createSiteRelease(o: SiteReleaseOptions) {
  const core = o.core
  const store = core.store
  const locale = core.project.locale
  const t$ = tr(M, locale)
  const rules = createReleaseRules(o.config, locale)
  const now = o.now ?? core.now
  const ids = { dev_pm: o.ids?.dev_pm ?? 'dev_pm', cto: o.ids?.cto ?? 'cto', pm: o.ids?.pm ?? 'pm' }
  const AGENT = ids.dev_pm

  const readReleases = async () => (await store.listSettings(AGENT, 'release:')).map((r) => r.value as unknown as ReleaseRecord).filter((r) => r?.version)
  const saveRelease = (r: ReleaseRecord) => store.setSetting(AGENT, `release:${r.version}`, toJson(r), AGENT)
  const work = (summary: string, result: Record<string, unknown> = {}) => core.recordWork(AGENT, 'site_release', summary.slice(0, 200), { result }).catch(() => undefined)

  function toRelTask(t: TaskRow, approved: boolean, culprit = false): RelTask {
    const p = (t.payload ?? {}) as Record<string, unknown>
    return { id: t.id, type: t.type, title: t.title, status: t.status, releaseDate: (p.release_date as string | undefined) ?? null, needsUi: !!p.needs_ui, designApproved: approved, paused: !!p.release_paused, culprit }
  }
  const approvedOf = async (t: TaskRow) => (o.designApproved ? !!(await o.designApproved(t)) : (t.result as { design_approved?: boolean } | null)?.design_approved === true)

  async function status() {
    const t = now().getTime()
    const recs = await readReleases()
    const makeup = recs.find((r) => makeupDue(r, t)) ?? null
    const releaseNow = rules.releaseDayNow(t)
    const mode: ReleaseMode = releaseNow ? 'release' : makeup ? 'makeup' : 'hotfix'
    return { releaseDayNow: releaseNow, horizon: rules.horizon(t), mode, makeup: makeup?.version ?? null, flagOn: await featureFlagOn(store, SITE_AUTO_RELEASE_FLAG) }
  }

  async function plan(p: { commits: RelCommit[]; mode?: ReleaseMode; approvedHotfix?: string[] }): Promise<{ mode: ReleaseMode; releaseDate: string | null; version: string | null; plan: ReleasePlan; devlog: { title: string; lines: string[] } }> {
    const t = now().getTime()
    const st = await status()
    const mode = p.mode ?? st.mode
    const recs = await readReleases()
    const makeupRec = mode === 'makeup' ? recs.find((r) => makeupDue(r, t)) ?? null : null
    const releaseDate = mode === 'release' ? st.releaseDayNow : mode === 'makeup' ? makeupRec?.date ?? null : null
    const taskIds = [...new Set(p.commits.flatMap((c) => c.taskIds))]
    const rows = taskIds.length ? await store.listTasks({ ids: taskIds, limit: 500 }) : []
    const culprits = new Set<string>()
    if (makeupRec) for (const r of await store.listTasks({ type: 'deploy_regression', refType: 'release', refId: makeupRec.version, limit: 5 })) for (const id of ((r.payload as { culprits?: string[] } | null)?.culprits ?? [])) culprits.add(id)
    const tasks: Record<string, RelTask> = {}
    for (const r of rows) tasks[r.id] = toRelTask(r, await approvedOf(r), culprits.has(r.id))
    const due: RelTask[] = []
    if (releaseDate) {
      const sched = await store.listTasks({ types: o.config.scheduledTaskTypes ?? ['dev_request'], limit: 500 })
      for (const r of sched) if (r.status !== 'cancelled' && r.status !== 'failed' && (r.payload as { release_date?: string } | null)?.release_date === releaseDate && !(makeupRec && !makeupRec.include.some((x) => x.taskId === r.id))) due.push(tasks[r.id] ?? toRelTask(r, await approvedOf(r), culprits.has(r.id)))
    }
    const shas = p.commits.map((c) => c.sha)
    const toPassed = (m: Record<string, string>) => m
    const day = ymdIn(rules.tz, t)
    const pushesToday = Number(((await store.getSetting(AGENT, `release_pushes:${day}`))?.value as number | undefined) ?? 0)
    const regressionFixed = makeupRec ? (await store.listTasks({ type: 'deploy_regression', refType: 'release', refId: makeupRec.version, limit: 5 })).every((r) => r.status === 'done') : undefined
    const result = rules.decideRelease({
      mode, releaseDate, commits: p.commits, tasks, dueTasks: due, ci: toPassed(await store.ciStatusBySha(shas)), smoke: toPassed(await store.ciStatusBySha(shas, 'smoke')),
      approvedHotfix: p.approvedHotfix ?? [], flagOn: st.flagOn, autoPushesToday: pushesToday, regressionFixed, offPeak: rules.isOffPeak(t, o.quietHour ? await o.quietHour().catch(() => null) : null),
    })
    const version = releaseDate ? versionOfDate(releaseDate) : null
    const pushed = result.push ? p.commits.slice(0, result.push.index + 1).filter((c) => !c.release) : []
    return {
      mode, releaseDate, version, plan: result,
      devlog: { title: mode === 'release' ? t$('devlogRelease', { version }) : mode === 'makeup' ? t$('devlogMakeup', { version }) : t$('devlogHotfix'), lines: pushed.map((c) => c.title) },
    }
  }

  /** 工人推完（或沒推）回報 */
  async function report(r: { mode: ReleaseMode; releaseDate: string | null; pushedSha: string | null; include: ReleasePlan['include']; defer: ReleasePlan['defer']; toSchedule?: ReleasePlan['toSchedule']; high?: ReleasePlan['pushedHigh']; error?: string | null }) {
    const t = now()
    const at = t.toISOString()
    const day = ymdIn(rules.tz, t.getTime())
    if (r.mode === 'hotfix') {
      if (r.pushedSha) {
        const k = `release_pushes:${day}`
        const n = Number(((await store.getSetting(AGENT, k))?.value as number | undefined) ?? 0)
        await store.setSetting(AGENT, k, n + 1, AGENT)
      }
    } else if (r.releaseDate) {
      const version = versionOfDate(r.releaseDate)
      const cur = (await store.getSetting(AGENT, `release:${version}`))?.value as unknown as ReleaseRecord | undefined
      if (r.mode === 'makeup' && cur) {
        await saveRelease({ ...cur, status: r.pushedSha ? 'makeup_released' : cur.status, makeup: cur.makeup ? { ...cur.makeup, done_at: r.pushedSha ? at : null, sha: r.pushedSha } : cur.makeup })
      } else {
        await saveRelease({ version, date: r.releaseDate, mode: r.mode, status: r.pushedSha ? 'released' : 'nothing', pushed_sha: r.pushedSha, pushed_at: r.pushedSha ? at : null, include: r.include.map((x) => ({ taskId: x.taskId, title: x.title })), defer: r.defer })
      }
      // 沒上的延到下一個上線日：任務與排程一起改、寫原因
      const nextDate = rules.after(r.releaseDate)
      for (const d of r.mode === 'release' ? r.defer : []) await deferTask(d.taskId, d.title, d.reason, r.releaseDate, nextDate, at)
    }
    // 不在排程的高風險新功能：自動排進下一個上線日（排程即同意）
    const next = rules.horizon(t.getTime(), 1)[0]
    for (const s of r.toSchedule ?? []) for (const id of s.taskIds) {
      const task = await store.getTask(id)
      if (!task || (task.payload as { release_date?: string } | null)?.release_date) continue
      await store.updateTask(id, { payload: toJson({ ...((task.payload ?? {}) as Record<string, unknown>), release_date: next.date, release_scheduled_reason: t$('scheduledReason', { reasons: s.reasons.join(t$('listSep')), period: next.period }) }) })
    }
    if (r.pushedSha && r.high?.length && o.alerts) {
      await o.alerts.raise({ kind: 'high_risk_deploy', key: `high_risk_deploy:${r.pushedSha.slice(0, 12)}`, title: t$('highTitle', { n: r.high.length }), body: r.high.map((h) => t$('highLine', { title: h.title, reasons: h.reasons.join(t$('listSep')), files: h.files.slice(0, 4).join(t$('listSep')) })).join('\n').slice(0, 1500), meta: { sha: r.pushedSha } }).catch(() => undefined)
    }
    let promoted: string[] = []
    if (r.pushedSha && r.mode === 'makeup' && o.deployer?.promote) promoted = (await o.deployer.promote(r.pushedSha).catch(() => ({ ok: false, promoted: [] as string[] }))).promoted ?? []
    await work(r.pushedSha ? t$('workPushed', { what: t$(r.mode === 'release' ? 'workRelease' : r.mode === 'makeup' ? 'workMakeup' : 'workHotfix'), n: r.include.length, d: r.defer.length }) : r.error ? t$('workFailed', { error: r.error }) : t$('workNothing', { d: r.defer.length }), { mode: r.mode, sha: r.pushedSha, defer: r.defer.length, promoted })
    return { ok: true, promoted }
  }

  async function deferTask(taskId: string, title: string, reason: string, from: string, to: string, at: string) {
    const task = await store.getTask(taskId)
    if (task) await store.updateTask(taskId, { payload: toJson({ ...((task.payload ?? {}) as Record<string, unknown>), release_date: to, deferred_from: from, defer_reason: reason }) })
    const fromKey = planKey(versionOfDate(from)), toKey = planKey(versionOfDate(to))
    const cur = (await store.getSetting(AGENT, fromKey))?.value as unknown as PlanLike | undefined
    if (!cur) return
    const nxt = ((await store.getSetting(AGENT, toKey))?.value as unknown as PlanLike | undefined) ?? null
    const itemTitle = cur.items.find((x) => title.includes(String(x.title)) || normTitle(String(x.title)) === normTitle(title.replace(/^【[^】]*】/, '')))?.title ?? title.replace(/^【[^】]*】/, '')
    const moved = applyDefer(cur, nxt, { period: versionOfDate(to), date: to }, String(itemTitle), reason, AGENT, at, locale)
    await store.setSetting(AGENT, fromKey, toJson(moved.cur), AGENT)
    await store.setSetting(AGENT, toKey, toJson(moved.next), AGENT)
  }

  /**
   * 專案的部署盯盤（自動退版）結果：退到這次推的版本 → 那期標「已退回」、開退版單給技術長（找原因、加一個會抓到它的測試、修好；
   * 24～48 小時內自動補上線）；每件退版次數 +1：兩次開「重新檢討」給資深產品經理與技術長（照樣自動重試）、三次暫停排下一期。
   */
  async function rollbacks(rows: { commit_sha: string | null; rollback_status: string | null; live_at: string; note?: string | null }[]) {
    const at = now().toISOString()
    const out: string[] = []
    const counts = (((await store.getSetting(AGENT, 'release_rollback_counts'))?.value as Record<string, number> | undefined) ?? {})
    let c = { ...counts }
    for (const rec of await readReleases()) {
      if (!rollbackHits(rec, rows)) continue
      const r = onRollback(rec, c, at)
      c = r.counts
      const live = liveSha(rec)
      const note = rows.find((x) => x.rollback_status === 'done' && x.commit_sha && live?.startsWith(x.commit_sha.slice(0, 12)))?.note ?? null
      await saveRelease({ ...r.rec, rollback_note: note })
      const { id } = await core.createTask({
        createdBy: AGENT, assignee: ids.cto, type: 'deploy_regression', title: t$('regressionTitle', { version: rec.version }), ref: { type: 'release', id: rec.version }, start: true, dueHours: 24,
        payload: { detail: t$('regressionDetail', { items: rec.include.map((x) => x.title).join(t$('listSep')), note }), version: rec.version, include: rec.include, culprits: [] },
      })
      out.push(id)
      for (const tid of r.rethink) {
        const task = await store.getTask(tid)
        await core.createTask({ createdBy: AGENT, assignee: ids.pm, type: 'release_rethink', title: t$('rethinkTitle', { title: task?.title ?? tid }), parentTaskId: tid, payload: { detail: t$('rethinkDetail'), task: tid } })
      }
      const next = rules.after(rec.date)
      for (const tid of r.pause) {
        const task = await store.getTask(tid)
        if (task) await store.updateTask(tid, { payload: toJson({ ...((task.payload ?? {}) as Record<string, unknown>), release_paused: true, release_date: next, defer_reason: t$('pauseReason') }) })
      }
      await work(t$('workRollback', { version: rec.version }), { version: rec.version, rethink: r.rethink.length, pause: r.pause.length })
    }
    await store.setSetting(AGENT, 'release_rollback_counts', toJson(c), AGENT)
    return { regressions: out }
  }

  /** PRD 開發路線：照排程重寫標記區塊（只換那段，其他章節不動） */
  async function writeRoadmap(html: string, p: { heading?: string; note?: string; sinceDays?: number } = {}): Promise<string> {
    const t = now().getTime()
    const since = ymdIn(rules.tz, t - (p.sinceDays ?? 30) * 86_400_000)
    const plans = (await store.listSettings(AGENT, 'plan:')).map((s) => s.value as unknown as { period: string; date: string; theme?: string; level?: string; items?: { title: string }[] })
    const recs = await readReleases()
    const tasks = await store.listTasks({ types: o.config.scheduledTaskTypes ?? ['dev_request'], limit: 1000 })
    const actual = actualStatus({ tasks: tasks.map((x) => ({ id: x.id, status: x.status, ref_id: x.ref_id, payload: x.payload as Record<string, unknown> | null })), releases: recs })
    const recOf = new Map(recs.map((r) => [r.version, r]))
    const periods = periodsFrom({ plans, actual, since, periodStatus: (period) => { const r = recOf.get(period); return r?.status === 'rolled_back' ? 'rolled_back' : r && r.status !== 'nothing' ? 'released' : 'planned' } }, locale)
    const inner = renderRoadmap({ heading: p.heading ?? t$('roadmapHeading'), note: p.note ?? t$('roadmapNote', { days: rules.days }), periods, generatedAt: now().toISOString(), hour: `${String(rules.hour).padStart(2, '0')}:00` }, locale)
    return replaceRoadmap(html, inner, locale)
  }

  /** 資深產品經理每天對帳：PRD 路線 vs 排程 vs 實際 */
  async function reconcile(html: string, p: { generatedAt?: string; sinceDays?: number } = {}): Promise<RoadmapDiff[]> {
    const t = now().getTime()
    const parsed = parseRoadmap(html)
    const genAt = p.generatedAt ?? (html.match(/(?:自動產生|auto-generated) (\d{4}-\d{2}-\d{2} \d{2}:\d{2})/)?.[1]?.replace(' ', 'T') ?? new Date(0).toISOString())
    const plans = (await store.listSettings(AGENT, 'plan:')).map((s) => s.value as unknown as { period: string; date: string; items: { title: string }[] }).filter((x) => x?.period)
    const tasks = await store.listTasks({ types: o.config.scheduledTaskTypes ?? ['dev_request'], limit: 1000 })
    const actual = actualStatus({ tasks: tasks.map((x) => ({ id: x.id, status: x.status, ref_id: x.ref_id })), releases: await readReleases() })
    return reconcileRoadmap({ prd: parsed ? { ...parsed, generatedAt: genAt } : null, plans: plans.map((x) => ({ ...x, items: x.items ?? [] })), actual, since: ymdIn(rules.tz, t - (p.sinceDays ?? 30) * 86_400_000), now: t }, locale)
  }

  return { locale, rules, status, plan, report, rollbacks, writeRoadmap, reconcile, readReleases }
}

export type SiteRelease = ReturnType<typeof createSiteRelease>

/** 框架無關的 /api/cron/site-release：action status｜plan｜report｜prd｜rollbacks（x-cron-secret 驗證） */
export async function handleSiteRelease(req: { headers: Record<string, string | undefined> | { get(n: string): string | null }; body: unknown }, d: { release: SiteRelease; secret: string | undefined }) {
  const get = (k: string) => (typeof (req.headers as { get?: unknown }).get === 'function' ? (req.headers as { get(n: string): string | null }).get(k) : (req.headers as Record<string, string | undefined>)[k] ?? null)
  if (!secretMatches(get('x-cron-secret'), d.secret)) return { status: 401, body: { error: 'Unauthorized' } }
  const b = (req.body ?? {}) as Record<string, unknown>
  try {
    switch (b.action) {
      case 'status': return { status: 200, body: await d.release.status() }
      case 'plan': return { status: 200, body: await d.release.plan({ commits: Array.isArray(b.commits) ? (b.commits as RelCommit[]) : [], mode: b.mode as ReleaseMode | undefined, approvedHotfix: Array.isArray(b.approvedHotfix) ? b.approvedHotfix.map(String) : [] }) }
      case 'report': return { status: 200, body: await d.release.report(b as unknown as Parameters<SiteRelease['report']>[0]) }
      case 'prd': return { status: 200, body: { html: await d.release.writeRoadmap(String(b.html ?? '')) } }
      case 'rollbacks': return { status: 200, body: await d.release.rollbacks(Array.isArray(b.rows) ? (b.rows as Parameters<SiteRelease['rollbacks']>[0]) : []) }
      default: return { status: 400, body: { error: tr(M, d.release.locale ?? 'zh-TW')('badAction') } }
    }
  } catch (e) {
    return { status: 500, body: { error: (e as Error).message.slice(0, 300) } }
  }
}
