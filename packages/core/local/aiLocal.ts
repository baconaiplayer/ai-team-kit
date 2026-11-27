/**
 * /api/cron/ai-local 的處理函數（框架無關）：工作主機上的地端工人（訂閱為主）只打這一支。
 * 範本 templates/api/ai-local.route.ts 示範怎麼接進 Next.js；其他框架照樣呼叫 handleAiLocal()。
 *
 * 驗證：header x-cron-secret 要等於專案注入的 secret（固定時間比對）。
 * GET → { ok, worker_on, local_dev_on, pending, pm_queued }，同時就是「地端在線」心跳（agent_settings system／local_heartbeat）
 * POST（JSON，action 必填）：
 *   flag { key }                                   → { ok, on }（工人自己查開關，查不到＝關）
 *   duty_run { job, ok, result?, error? }          → 本機排程做完回報（職責巡查用）
 *   dev_claim { worker }                           → { ok, task }（本機開發佇列拿一張；ai_local_dev 關著回 null）
 *   dev_heartbeat { taskId } / dev_done { taskId, commit, summary, files } / dev_fail { taskId, reason }
 *   claim { kinds?, worker?, limit? }               → { ok, jobs }（本機待辦表；ai_local_worker 關著回空）
 *   complete { id, result } / fail { id, error }
 *   pm_claim { limit?, target? }                    → { ok, commands }（指令信箱；ai_local_worker 關著回空）
 *   pm_update { id, status?, reply? } / pm_step { id, kind, title?, text? } / pm_history { id, q?, before? }
 * 不給任意 SQL；要加查資料的動作就新增一個 case，權限照 pm_commands.created_by_* 擋。
 */
import { timingSafeEqual } from 'node:crypto'
import { featureFlagOn } from '../flags'
import type { PmCommandRow, Store } from '../store/types'
import { getLocale, tr, type Locale } from '../i18n'
import { M } from './messages'

export const LOCAL_WORKER_FLAG = 'ai_local_worker'
export const LOCAL_DEV_FLAG_KEY = 'ai_local_dev'

export interface AiLocalRequest {
  method: string
  headers: Record<string, string | undefined> | { get(name: string): string | null }
  body?: unknown
}

export interface AiLocalResponse {
  status: number
  body: Record<string, unknown>
}

export interface AiLocalDeps {
  store: Store
  secret: string | undefined
  now?: () => Date
  /** 本機開發卡住幾小時算失敗、失敗幾次放棄 */
  dev?: { stuckHours?: number; maxFails?: number }
  /** 錯誤訊息的語言（給 project.locale；沒給看 AITEAM_LANG／系統語言） */
  locale?: Locale
}

const FINAL = ['done', 'failed', 'cancelled']
const header = (h: AiLocalRequest['headers'], k: string): string | null => {
  if (typeof (h as { get?: unknown }).get === 'function') return (h as { get(n: string): string | null }).get(k)
  const rec = h as Record<string, string | undefined>
  return rec[k] ?? rec[k.toLowerCase()] ?? null
}

function authed(req: AiLocalRequest, secret: string | undefined): boolean {
  const got = header(req.headers, 'x-cron-secret') ?? ''
  if (!secret || !got) return false
  const a = Buffer.from(got)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

const cut = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined)

export async function handleAiLocal(req: AiLocalRequest, d: AiLocalDeps): Promise<AiLocalResponse> {
  if (!authed(req, d.secret)) return { status: 401, body: { error: 'Unauthorized' } }
  const s = d.store
  const now = d.now ?? (() => new Date())
  const iso = () => now().toISOString()
  const t = tr(M, d.locale ?? getLocale())

  if (req.method === 'GET') {
    await s.setSetting('system', 'local_heartbeat', { at: iso() }, 'local')
    return {
      status: 200,
      body: {
        ok: true,
        worker_on: await featureFlagOn(s, LOCAL_WORKER_FLAG),
        local_dev_on: await featureFlagOn(s, LOCAL_DEV_FLAG_KEY),
        pending: await s.countLocalJobs(),
        pm_queued: await s.countPmCommands('queued'),
      },
    }
  }
  if (req.method !== 'POST') return { status: 405, body: { error: 'method' } }
  const b = (req.body && typeof req.body === 'object' ? req.body : null) as Record<string, unknown> | null
  if (!b || typeof b.action !== 'string') return { status: 400, body: { error: t('needAction') } }

  switch (b.action) {
    case 'flag':
      return { status: 200, body: { ok: true, on: typeof b.key === 'string' ? await featureFlagOn(s, b.key) : false } }

    case 'duty_run': {
      // 本機排程（launchd）做完回報一聲：收件匣的職責巡查讀進來記在負責人名下
      if (typeof b.job !== 'string' || !b.job.trim()) return { status: 400, body: { error: t('needJob') } }
      const id = await s.insertDutyRun({ job: b.job.slice(0, 80), ok: b.ok !== false, result: (b.result ?? null) as never, error: typeof b.error === 'string' ? b.error.slice(0, 500) : null, at: iso() })
      return { status: 200, body: { ok: true, id } }
    }
    case 'dev_claim': {
      if (!(await featureFlagOn(s, LOCAL_DEV_FLAG_KEY))) return { status: 200, body: { ok: true, task: null, off: true } }
      const task = await s.devClaim(String(b.worker ?? 'local'), iso(), d.dev)
      return { status: 200, body: { ok: true, task } }
    }
    case 'dev_heartbeat':
      return { status: 200, body: { ok: await s.devHeartbeat(String(b.taskId ?? ''), iso()) } }
    case 'dev_done': {
      const files = Array.isArray(b.files) ? b.files.map(String).slice(0, 200) : []
      const ok = await s.devDone(String(b.taskId ?? ''), { commit: String(b.commit ?? ''), summary: String(b.summary ?? ''), files }, iso())
      return { status: ok ? 200 : 409, body: ok ? { ok } : { ok, error: 'not_building' } }
    }
    case 'dev_fail': {
      const state = await s.devFail(String(b.taskId ?? ''), String(b.reason ?? ''), iso(), d.dev)
      return { status: state ? 200 : 409, body: state ? { ok: true, state } : { ok: false, error: 'not_building' } }
    }

    case 'claim': {
      if (!(await featureFlagOn(s, LOCAL_WORKER_FLAG))) return { status: 200, body: { ok: true, jobs: [] } }
      const kinds = Array.isArray(b.kinds) ? b.kinds.map(String) : null
      const jobs = await s.claimLocalJobs(kinds, String(b.worker ?? 'worker'), Math.min(50, Math.max(1, Number(b.limit) || 1)), iso())
      return { status: 200, body: { ok: true, jobs } }
    }
    case 'complete':
    case 'fail': {
      const r = b.result as { error?: unknown } | undefined
      const err = b.action === 'fail' ? String(b.error ?? t('noReason')) : typeof r?.error === 'string' ? r.error : ''
      const st = await s.finishLocalJob(Number(b.id), err ? { error: err } : { result: (b.result ?? {}) as never }, iso())
      return st ? { status: 200, body: { ok: true, id: b.id, status: st } } : { status: 409, body: { error: 'not_claimable' } }
    }

    case 'pm_claim': {
      if (!(await featureFlagOn(s, LOCAL_WORKER_FLAG))) return { status: 200, body: { ok: true, commands: [] } }
      const commands = await s.claimPmCommands(Math.min(10, Math.max(1, Number(b.limit) || 1)), iso(), typeof b.target === 'string' ? b.target : 'pm')
      return { status: 200, body: { ok: true, commands } }
    }
    case 'pm_step': {
      const c = await s.getPmCommand(Number(b.id))
      if (!c) return { status: 404, body: { error: 'not_found' } }
      const step = { at: iso(), kind: cut(b.kind, 20) ?? 'say', title: cut(b.title, 600), text: cut(b.text, 600) }
      await s.updatePmCommand(c.id, { progress: [...(c.progress ?? []), step].slice(-200), ...(c.status === 'planning' ? { status: 'running' as const } : {}) })
      return { status: 200, body: { ok: true } }
    }
    case 'pm_update': {
      const patch: Partial<PmCommandRow> = {}
      if (typeof b.status === 'string') {
        if (!['queued', 'planning', 'running', 'done', 'failed', 'cancelled'].includes(b.status)) return { status: 400, body: { error: t('badStatus') } }
        patch.status = b.status as PmCommandRow['status']
        if (FINAL.includes(b.status)) patch.done_at = iso()
      }
      if (typeof b.reply === 'string') patch.reply = b.reply.slice(0, 8000)
      const c = await s.updatePmCommand(Number(b.id), patch)
      return c ? { status: 200, body: { ok: true, command: c } } : { status: 404, body: { error: 'not_found' } }
    }
    case 'pm_history': {
      const cur = await s.getPmCommand(Number(b.id))
      if (!cur?.created_by) return { status: 200, body: { ok: true, rows: [], has_more: false } }
      const rows = await s.pmHistory(cur.created_by, { beforeId: b.before ? Number(b.before) : undefined, q: typeof b.q === 'string' ? b.q : undefined, limit: 21, target: cur.target })
      return {
        status: 200,
        body: { ok: true, rows: rows.slice(0, 20).map((r) => ({ id: r.id, text: r.text.slice(0, 500), reply: (r.reply ?? '').slice(0, 1500), created_at: r.created_at })), has_more: rows.length > 20 },
      }
    }
    default:
      return { status: 400, body: { error: t('unknownAction', { a: String(b.action) }) } }
  }
}
