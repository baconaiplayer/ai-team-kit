/**
 * 網站固定上線日＋自動推版（純函式）。伺服器那一側在 ./server.ts、工作主機上的工人 npx ai-team-kit worker release。
 *
 * 節奏（專案設定 ReleaseConfig.cadence）：錨點、間隔、上線時刻、時區；上線日當天 windowHours 內可以推。
 * 上線日那天四個條件缺一不推：① CI 綠 ② 冒煙測過 ③ 有畫面的項目設計主管審過 ④ change-risk：high 只准是排程上的項目。
 *   沒過的那件延到下一個上線日，排程與 PRD 自動改日期並寫原因（applyDefer）。
 * 不在排程的臨時修改：
 *   - low 的小修隨時可上（hotfix，同樣要 CI 綠＋冒煙測、一天最多 maxPerDay 次）
 *   - 問題修正（fixTaskTypes）不分風險自動推，high 的挑離峰（offPeakHours 或使用量最低的那個小時）——自動修正並自己找時間推
 *   - high 的新功能（不是修正、不在排程）自動排進下一個上線日（排程即同意）
 * 只有 AI 團隊的 commit（訊息帶「<前綴>-Task: <任務 id>」或發版紀錄「<前綴>-Release:」，前綴是專案設定）會被自動推；
 *   沒帶的＝老闆交辦或手動的，照舊等老闆說推。
 * 退版：那一期標「已退回」；修好後 24～48 小時內補上線；同一件退兩次重新檢討做法（照樣自動重試）、退三次暫停排進下一個上線日。
 */
import { wallClock, ymdIn, zonedToUtc } from '../time'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export interface ReleaseConfig {
  cadence: { anchor: string; days?: number; releaseHour?: number; timezone: string }
  /** 上線日當天幾小時內還可以推（CI 或冒煙測晚一點出來還來得及），預設 5 */
  windowHours?: number
  /** 問題修正的任務種類：不分風險自動推（high 的挑離峰） */
  fixTaskTypes?: string[]
  /** 排程上的項目種類（開發需求），預設 dev_request */
  scheduledTaskTypes?: string[]
  /** 離峰（專案時區，含頭不含尾），預設 3～6 點 */
  offPeakHours?: [number, number]
  /** 不在上線日的自動推一天最多幾次，預設 3 */
  maxPerDay?: number
  /** commit 訊息標記的前綴：<prefix>-Task: <id>、<prefix>-Release:，預設 Team */
  trailerPrefix?: string
}

export const DEFAULT_FIX_TASK_TYPES = ['client_error_fix', 'deploy_regression', 'ci_fix', 'duty_job_fix', 'release_rethink', 'quality_escalation']
export const MAKEUP_MIN_HOURS = 24
export const MAKEUP_MAX_HOURS = 48
export const RETHINK_AFTER_ROLLBACKS = 2
export const PAUSE_AFTER_ROLLBACKS = 3
export const SITE_AUTO_RELEASE_FLAG = 'site_auto_release'

const DAY = 86_400_000
export const versionOfDate = (date: string) => `v${date.replace(/-/g, '.')}`

/** commit 訊息 → 任務 id 與是不是發版紀錄 */
export function parseTrailers(msg: string, prefix = 'Team'): { taskIds: string[]; release: boolean } {
  const p = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const taskIds = [...msg.matchAll(new RegExp(`^${p}-Task:\\s*([0-9a-f-]{36})\\s*$`, 'gim'))].map((m) => m[1].toLowerCase())
  return { taskIds, release: new RegExp(`^${p}-Release:`, 'im').test(msg) }
}

export interface RelCommit { sha: string; title: string; files: string[]; risk: 'low' | 'high'; reasons?: string[]; taskIds: string[]; release?: boolean }
export interface RelTask { id: string; type: string; title: string; status: string; releaseDate?: string | null; needsUi?: boolean; designApproved?: boolean; paused?: boolean; culprit?: boolean }
export type ReleaseMode = 'release' | 'hotfix' | 'makeup'
export interface ReleaseInput {
  mode: ReleaseMode
  releaseDate: string | null
  commits: RelCommit[]
  tasks: Record<string, RelTask>
  dueTasks: RelTask[]
  ci: Record<string, string>
  smoke: Record<string, string>
  approvedHotfix: string[]
  flagOn: boolean
  autoPushesToday: number
  regressionFixed?: boolean
  offPeak?: boolean
}
export interface StopInfo { sha: string; title: string; reason: string; kind: 'owner' | 'scheduled' | 'high' | 'not_ready' | 'off_peak' }
export interface ReleasePlan {
  push: { sha: string; full: boolean; index: number } | null
  include: { taskId: string; title: string; high?: boolean }[]
  pushedHigh: { sha: string; title: string; files: string[]; reasons: string[] }[]
  defer: { taskId: string; title: string; reason: string }[]
  blocked: string[]
  stop: StopInfo | null
  toSchedule: { sha: string; title: string; reasons: string[]; taskIds: string[] }[]
}

const DOC_RE = /(\.md$|^docs\/)/
export const isDocsOnly = (c: Pick<RelCommit, 'files'>) => c.files.every((f) => DOC_RE.test(f))
export const normTitle = (t: string) => t.replace(/[\s「」『』（）()【】，,。．.、：:！!？?]/g, '').toLowerCase()

export function createReleaseRules(cfg: ReleaseConfig, locale: Locale = 'zh-TW') {
  const t$ = tr(M, locale)
  const tz = cfg.cadence.timezone
  const days = cfg.cadence.days ?? 14
  const hour = cfg.cadence.releaseHour ?? 4
  const windowHours = cfg.windowHours ?? 5
  const fixTypes = cfg.fixTaskTypes ?? DEFAULT_FIX_TASK_TYPES
  const schedTypes = cfg.scheduledTaskTypes ?? ['dev_request']
  const [offA, offB] = cfg.offPeakHours ?? [3, 6]
  const maxPerDay = cfg.maxPerDay ?? 3
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cfg.cadence.anchor)) throw new Error(t$('badAnchor', { anchor: cfg.cadence.anchor }))
  const anchorMs = Date.parse(`${cfg.cadence.anchor}T00:00:00Z`)

  const slotDate = (k: number) => new Date(anchorMs + k * days * DAY).toISOString().slice(0, 10)
  const releaseAt = (date: string) => { const [y, m, d] = date.split('-').map(Number); return zonedToUtc(tz, y, m, d, hour) }
  function isReleaseDate(date: string): boolean {
    const d = Date.parse(`${date}T00:00:00Z`)
    if (Number.isNaN(d) || d < anchorMs) return false
    return Math.round((d - anchorMs) / DAY) % days === 0
  }
  function onOrAfter(date: string): string {
    const d = Date.parse(`${date}T00:00:00Z`)
    if (Number.isNaN(d) || d <= anchorMs) return cfg.cadence.anchor
    return slotDate(Math.ceil((d - anchorMs) / DAY / days))
  }
  const after = (date: string) => onOrAfter(new Date(Date.parse(`${date}T00:00:00Z`) + DAY).toISOString().slice(0, 10))
  function horizon(now = Date.now(), n = 4, full = 2) {
    let k = 0
    while (releaseAt(slotDate(k)) <= now) k++
    return Array.from({ length: n }, (_, i) => { const date = slotDate(k + i); return { period: versionOfDate(date), date, index: i, level: (i < full ? 'full' : 'rough') as 'full' | 'rough' } })
  }
  /** 現在是不是上線日的推版時間窗（是的話回那天日期） */
  function releaseDayNow(now = Date.now()): string | null {
    const date = ymdIn(tz, now)
    if (!isReleaseDate(date)) return null
    const t0 = releaseAt(date)
    return now >= t0 && now < t0 + windowHours * 3600_000 ? date : null
  }
  function isOffPeak(now = Date.now(), quietHour: number | null = null): boolean {
    const h = wallClock(tz, now).h
    return (h >= offA && h < offB) || (quietHour != null && h === quietHour)
  }

  const isFixTask = (t: Pick<RelTask, 'type'>) => fixTypes.includes(t.type)
  const isScheduled = (t: RelTask) => !isFixTask(t) && (schedTypes.includes(t.type) || !!t.releaseDate)

  function commitBlock(c: RelCommit, i: ReleaseInput): StopInfo | null {
    const stop = (kind: StopInfo['kind'], reason: string): StopInfo => ({ sha: c.sha, title: c.title, kind, reason })
    if (c.release) return null
    if (!c.taskIds.length) return stop('owner', t$('stopOwner'))
    const ts = c.taskIds.map((id) => i.tasks[id]).filter(Boolean) as RelTask[]
    const sched = ts.filter(isScheduled)
    if (sched.length) {
      for (const t of sched) {
        if (i.mode === 'hotfix') return stop('scheduled', t$('stopScheduledHotfix', { title: t.title, date: t.releaseDate ?? '' }))
        if (t.releaseDate !== i.releaseDate) return stop('scheduled', t$('stopScheduledOther', { title: t.title, date: t.releaseDate ?? null }))
        if (t.paused) return stop('not_ready', t$('stopPaused', { title: t.title }))
        if (t.culprit) return stop('not_ready', t$('stopCulprit', { title: t.title }))
        if (t.status !== 'done') return stop('not_ready', t$('stopNotDone', { title: t.title }))
        if (t.needsUi && !t.designApproved) return stop('not_ready', t$('stopNoDesign', { title: t.title }))
      }
      return null
    }
    if (ts.some(isFixTask)) {
      if (c.risk === 'high' && !i.offPeak && i.mode === 'hotfix') return stop('off_peak', t$('stopOffPeak'))
      return null
    }
    if (c.risk === 'low') return null
    if (i.approvedHotfix.includes(c.sha)) return null
    return stop('high', t$('stopHigh', { reasons: (c.reasons ?? []).slice(0, 3).join(t$('listSep')) }))
  }

  function windowOk(commits: RelCommit[], k: number, results: Record<string, string>): boolean {
    for (let j = k; j < commits.length; j++) {
      if (j > k && !isDocsOnly(commits[j])) break
      if (results[commits[j].sha] === 'passed') return true
    }
    return false
  }

  function decideRelease(i: ReleaseInput): ReleasePlan {
    const out: ReleasePlan = { push: null, include: [], defer: [], blocked: [], stop: null, toSchedule: [], pushedHigh: [] }
    for (const c of i.commits) {
      if (c.release || c.risk !== 'high' || i.approvedHotfix.includes(c.sha) || !c.taskIds.length) continue
      const ts = c.taskIds.map((id) => i.tasks[id]).filter(Boolean) as RelTask[]
      if (!ts.length || ts.some(isScheduled) || ts.some(isFixTask)) continue
      out.toSchedule.push({ sha: c.sha, title: c.title, reasons: c.reasons ?? [], taskIds: ts.map((t) => t.id) })
    }
    if (!i.flagOn) { out.blocked.push(t$('blockedFlag', { flag: SITE_AUTO_RELEASE_FLAG })); return out }
    if (i.mode !== 'hotfix' && !i.releaseDate) { out.blocked.push(t$('blockedNotDay')); return out }
    if (i.mode === 'hotfix' && i.autoPushesToday >= maxPerDay) { out.blocked.push(t$('blockedMaxPerDay', { n: i.autoPushesToday, max: maxPerDay })); return out }
    if (i.mode === 'makeup' && !i.regressionFixed) { out.blocked.push(t$('blockedRegression')); return out }

    let end = i.commits.length
    for (let k = 0; k < i.commits.length; k++) {
      const b = commitBlock(i.commits[k], i)
      if (b) { out.stop = b; end = k; break }
    }
    if (out.stop) out.blocked.push(t$('blockedStop', { sha: out.stop.sha.slice(0, 8), title: out.stop.title, reason: out.stop.reason }))
    let pushIdx = -1
    let sawCode = false
    for (let k = end - 1; k >= 0; k--) {
      if (isDocsOnly(i.commits[k])) continue
      sawCode = true
      const ci = windowOk(i.commits, k, i.ci)
      const smoke = windowOk(i.commits, k, i.smoke)
      if (ci && smoke) {
        pushIdx = k
        while (pushIdx + 1 < end && isDocsOnly(i.commits[pushIdx + 1])) pushIdx++
        break
      }
      if (k === end - 1 || out.blocked.length === (out.stop ? 1 : 0)) out.blocked.push(`${i.commits[k].sha.slice(0, 8)} ${ci ? '' : t$('ciNotGreen')}${!ci && !smoke ? t$('listSep') : ''}${smoke ? '' : t$('smokeNotPassed')}`)
    }
    if (!sawCode && end > 0) pushIdx = end - 1
    if (pushIdx >= 0) out.push = { sha: i.commits[pushIdx].sha, full: pushIdx === i.commits.length - 1, index: pushIdx }
    else if (!out.blocked.length) out.blocked.push(i.commits.length ? t$('noPushable') : t$('nothingNew'))

    const pushed = new Set(i.commits.slice(0, pushIdx + 1).flatMap((c) => c.taskIds))
    const anyCommit = new Set(i.commits.flatMap((c) => c.taskIds))
    if (i.mode !== 'hotfix') {
      for (const t of i.dueTasks) {
        if (pushed.has(t.id) && !i.commits.slice(pushIdx + 1).some((c) => c.taskIds.includes(t.id))) { out.include.push({ taskId: t.id, title: t.title, high: i.commits.slice(0, pushIdx + 1).some((c) => c.risk === 'high' && c.taskIds.includes(t.id)) }); continue }
        if (i.mode === 'makeup') continue
        const own = i.commits.filter((c) => c.taskIds.includes(t.id))
        const blockOwn = own.map((c) => commitBlock(c, i)).find(Boolean)
        const reason = t.paused ? t$('deferPaused')
          : t.status !== 'done' ? t$('deferNotDone')
          : t.needsUi && !t.designApproved ? t$('deferNoDesign')
          : !own.length && !anyCommit.has(t.id) ? t$('deferNoCommit')
          : blockOwn ? blockOwn.reason
          : out.stop ? t$('deferBlockedBy', { title: out.stop.title, reason: out.stop.reason })
          : t$('deferCiSmoke')
        out.defer.push({ taskId: t.id, title: t.title, reason })
      }
    }
    if (!out.push && i.mode === 'release' && !out.defer.length && i.dueTasks.length) out.defer = i.dueTasks.map((t) => ({ taskId: t.id, title: t.title, reason: t$('deferNotPushed') }))
    out.pushedHigh = i.commits.slice(0, pushIdx + 1).filter((c) => c.risk === 'high' && !c.release).map((c) => ({ sha: c.sha, title: c.title, files: c.files.slice(0, 20), reasons: c.reasons ?? [] }))
    return out
  }

  return { locale, tz, days, hour, maxPerDay, slotDate, releaseAt, isReleaseDate, onOrAfter, after, horizon, releaseDayNow, isOffPeak, isFixTask, isScheduled, commitBlock, decideRelease, trailerPrefix: cfg.trailerPrefix ?? 'Team' }
}
export type ReleaseRules = ReturnType<typeof createReleaseRules>

/** 一天 24 小時的量 → 最安靜的小時（同量取早的） */
export function quietestHour(perHour: number[]): number | null {
  if (perHour.length !== 24 || perHour.every((x) => !x)) return null
  let best = 0
  for (let h = 1; h < 24; h++) if (perHour[h] < perHour[best]) best = h
  return best
}

// ─────────────────────────────── 延期與排程異動 ───────────────────────────────

export interface PlanChange { at: string; kind: 'defer' | 'remove' | 'add' | 'rollback' | 'makeup'; title: string; from?: string; to?: string; reason: string; by: string }
export interface PlanLike { period: string; date: string; items: { title: string; [k: string]: unknown }[]; changes?: PlanChange[]; [k: string]: unknown }

/** 把一件從這期搬到下一期：兩邊都記異動與原因（原因沒寫不准搬） */
export function applyDefer(cur: PlanLike, next: PlanLike | null, nextSlot: { period: string; date: string }, title: string, reason: string, by: string, at = new Date().toISOString(), locale: Locale = 'zh-TW'): { cur: PlanLike; next: PlanLike } {
  if (!reason.trim()) throw new Error(tr(M, locale)('deferNeedReason'))
  const k = normTitle(title)
  const item = cur.items.find((x) => normTitle(String(x.title)) === k)
  const curOut: PlanLike = { ...cur, items: cur.items.filter((x) => normTitle(String(x.title)) !== k), changes: [...(cur.changes ?? []), { at, kind: 'defer', title, from: cur.period, to: nextSlot.period, reason, by }] }
  const base: PlanLike = next ?? { period: nextSlot.period, date: nextSlot.date, level: 'rough', theme: tr(M, locale)('deferTheme'), goals: [], ideas: [], items: [] }
  const moved = { ...(item ?? { title, why: '', detail: '', expected: '' }), deferred_from: cur.period, defer_reason: reason }
  return {
    cur: curOut,
    next: { ...base, items: base.items.some((x) => normTitle(String(x.title)) === k) ? base.items : [...base.items, moved], changes: [...(base.changes ?? []), { at, kind: 'defer', title, from: cur.period, to: nextSlot.period, reason, by }] },
  }
}

/** 重新規劃時被拿掉的件：一定要有原因 */
export function removedChanges(prev: { title: string }[], next: { title: string }[], dropped: { title: string; reason: string }[], by: string, at = new Date().toISOString(), locale: Locale = 'zh-TW'): PlanChange[] {
  const keep = new Set(next.map((x) => normTitle(x.title)))
  const why = new Map(dropped.map((d) => [normTitle(d.title), d.reason]))
  return prev.filter((x) => !keep.has(normTitle(x.title))).map((x) => ({ at, kind: 'remove' as const, title: x.title, reason: why.get(normTitle(x.title)) || tr(M, locale)('removedNoReason'), by }))
}

// ─────────────────────────────── 退版 ───────────────────────────────

export interface ReleaseRecord {
  version: string
  date: string
  mode: ReleaseMode
  status: 'released' | 'rolled_back' | 'makeup_released' | 'nothing'
  pushed_sha: string | null
  pushed_at: string | null
  include: { taskId: string; title: string }[]
  defer: { taskId: string; title: string; reason: string }[]
  rolled_back_at?: string | null
  rollback_note?: string | null
  makeup?: { from: string; until: string; done_at?: string | null; sha?: string | null } | null
}

type LiveRec = Pick<ReleaseRecord, 'pushed_sha' | 'pushed_at' | 'status' | 'makeup'>

/** 這期現在在線上的 commit：補上線過的是補上線那個，否則是上線日推的那個 */
export function liveSha(rec: LiveRec): string | null {
  return rec.status === 'makeup_released' ? rec.makeup?.sha ?? null : rec.pushed_sha
}
function liveAt(rec: LiveRec): string | null {
  return rec.status === 'makeup_released' ? rec.makeup?.done_at ?? null : rec.pushed_at
}

/**
 * 部署盯盤的自動退版有沒有退到這期現在在線上的版本（commit 前 12 碼對得上、時間在推之後）。
 * 補上線過的看補上線那次：舊的那筆退版紀錄不會再算一次（不然次數一直加、退版單一直開）。
 */
export function rollbackHits(rec: LiveRec, rows: { commit_sha: string | null; rollback_status: string | null; live_at: string; rollback_at?: string | null }[]): boolean {
  const sha = liveSha(rec)
  const at = liveAt(rec)
  if (!sha || !at || rec.status === 'rolled_back') return false
  const t0 = Date.parse(at) - 10 * 60_000
  return rows.some((r) => r.rollback_status === 'done' && !!r.commit_sha && sha.startsWith(r.commit_sha.slice(0, 12)) && Date.parse(r.live_at) >= t0)
}

/** 退版後：這期改「已退回」、開補上線窗；每件退版次數 +1：到 2 次重新檢討、到 3 次暫停排進下一個上線日 */
export function onRollback(rec: ReleaseRecord, counts: Record<string, number>, at = new Date().toISOString()): { rec: ReleaseRecord; counts: Record<string, number>; rethink: string[]; pause: string[] } {
  const t = Date.parse(at)
  const next = { ...counts }
  const rethink: string[] = []
  const pause: string[] = []
  for (const it of rec.include) {
    next[it.taskId] = (next[it.taskId] ?? 0) + 1
    if (next[it.taskId] >= PAUSE_AFTER_ROLLBACKS) pause.push(it.taskId)
    else if (next[it.taskId] >= RETHINK_AFTER_ROLLBACKS) rethink.push(it.taskId)
  }
  return {
    rec: { ...rec, status: 'rolled_back', rolled_back_at: at, makeup: { from: new Date(t + MAKEUP_MIN_HOURS * 3600_000).toISOString(), until: new Date(t + MAKEUP_MAX_HOURS * 3600_000).toISOString(), done_at: null, sha: null } },
    counts: next, rethink, pause,
  }
}

export function makeupDue(rec: ReleaseRecord, now = Date.now()): boolean {
  if (rec.status !== 'rolled_back' || !rec.makeup || rec.makeup.done_at) return false
  return now >= Date.parse(rec.makeup.from) && now < Date.parse(rec.makeup.until)
}
