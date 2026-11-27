/**
 * 核心通報來源（任何專案都有的）：網站掛、自動退版、資安、地端斷線、AI 費用暴增、有待確認、排程壞兩天、每天摘要
 * （每週一那天的摘要多一段上週 AI 用量與難度調整建議，aiUsage: false 關掉）。
 * 要專案資料的部分用注入：網站網址（siteUrls＋fetch）、資安事件（security）、摘要內容（digestLines）。
 * 專案自己的來源（金流、風控…）照 AlertSource 寫一支，加進 createOwnerAlerts({ sources })。
 * 不推：自動修好的一般錯誤、員工進度、會議紀錄。
 */
import { difficultyTuning, usageReport, usageWeeklyLines, type TuningRules } from '../models/usage'
import { listPending } from '../owner'
import { dayStartIso, wallClock, ymdIn } from '../time'
import type { AlertCollectCtx, AlertSource } from './index'
import { aiCostSpike, rollbackTitle } from './rules'
import { tr } from '../i18n'
import { M } from './messages'

const T = (ctx: AlertCollectCtx) => tr(M, ctx.core.project.locale)

export type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<{ status: number }>

export interface CoreSourceOptions {
  /** 直接打這些網址（首頁、後台登入頁…），失敗再試一次；回 5xx 或連不上＝網站掛了 */
  siteUrls?: { key: string; url: string; title: string }[]
  fetch?: FetchLike
  /** 專案的資安事件（後台登入鎖定暴增、資料權限被關…）：每次回「現在有狀況」的清單，沒在清單裡的自動收尾 */
  security?: () => Promise<{ key: string; title: string; body?: string }[]>
  /** 地端心跳超過幾分鐘算斷線（預設 10） */
  heartbeatMaxMinutes?: number
  /** 上線紀錄放在誰的設定底下（release:<版本>），預設 dev_pm */
  releaseAgent?: string
  /** 每天摘要的內容（昨天的營收、會員…專案自己給）；核心另外加自動修了幾件、上線了什麼 */
  digestLines?: (now: Date) => Promise<string[]>
  /** 退版的顯示名稱 */
  siteName?: string
  /**
   * 每天摘要裡的「上週 AI 用量」：預設週一（專案時區）那天帶，上週沒有呼叫就不帶。
   * weekday 0＝週日…6＝週六；tuning 調建議的門檻（current 預設用專案的 difficulty）。false＝不帶。
   */
  aiUsage?: false | { weekday?: number; tuning?: TuningRules }
}

export function coreAlertSources(o: CoreSourceOptions = {}): AlertSource[] {
  const out: AlertSource[] = []

  if (o.siteUrls?.length && o.fetch) {
    const f = o.fetch
    out.push({
      name: 'site_down',
      async collect(ctx) {
        for (const s of o.siteUrls!) {
          let bad: string | null = null
          for (let i = 0; i < 2; i++) {
            try {
              const r = await f(s.url, { method: 'GET', redirect: 'manual' })
              if (r.status < 500) { bad = null; break }
              bad = T(ctx)('siteStatus', { status: r.status })
            } catch (e) { bad = (e as Error).message.slice(0, 80) }
          }
          if (bad) await ctx.up({ kind: 'site_down', key: `site:${s.key}`, title: T(ctx)('siteDown', { title: s.title }), body: bad })
          else await ctx.down('site_down', `site:${s.key}`)
        }
      },
    })
  }

  out.push({
    name: 'rollback',
    async collect(ctx) {
      const rows = await ctx.core.store.listSettings(o.releaseAgent ?? 'dev_pm', 'release:')
      const recs = rows.map((r) => r.value as { version?: string; status?: string; rolled_back_at?: string; rollback_note?: string; rollbacks?: number }).filter((r) => r?.version)
      const day = ctx.now.getTime() - 86_400_000
      const recent = recs.filter((r) => r.rolled_back_at && Date.parse(r.rolled_back_at) >= day).length
      const t = T(ctx)
      for (const r of recs) {
        const key = `rollback:${r.version}`
        if (r.status === 'rolled_back') await ctx.up({ kind: 'rollback', key, title: rollbackTitle({ name: o.siteName ?? t('siteName'), status: 'done', nth: recent || 1, paused: recent >= 3, reason: r.rollback_note ?? '' }, ctx.core.project.locale), body: t('rollbackBody', { version: r.version! }), fingerprint: r.rolled_back_at ?? null })
        else if (r.status === 'makeup_released') await ctx.down('rollback', key, t('makeup', { version: r.version! }))
      }
    },
  })

  if (o.security) {
    const sec = o.security
    out.push({
      name: 'security',
      async collect(ctx) {
        const now = await sec()
        const keys = new Set(now.map((x) => `security:${x.key}`))
        for (const x of now) await ctx.up({ kind: 'security', key: `security:${x.key}`, title: x.title, body: x.body })
        for (const k of await ctx.openKeys('security')) if (!keys.has(k)) await ctx.down('security', k)
      },
    })
  }

  out.push({
    name: 'worker_down',
    async collect(ctx) {
      const hb = (await ctx.core.store.getSetting('system', 'local_heartbeat'))?.value as { at?: string } | undefined
      if (!hb?.at) return // 還沒接地端的專案不報
      const min = (ctx.now.getTime() - Date.parse(hb.at)) / 60_000
      if (min > (o.heartbeatMaxMinutes ?? 10)) await ctx.up({ kind: 'worker_down', key: 'worker:heartbeat', title: T(ctx)('workerDown', { min: Math.floor(min) }), body: T(ctx)('workerDownBody') })
      else await ctx.down('worker_down', 'worker:heartbeat')
    },
  })

  out.push({
    name: 'ai_cost',
    async collect(ctx) {
      const tz = ctx.core.project.timezone
      const t = ctx.now.getTime()
      const starts = Array.from({ length: 8 }, (_, i) => dayStartIso(tz, t - i * 86_400_000))
      const cum = await Promise.all(starts.map((s) => ctx.core.store.countAiCalls({ since: s, via: 'api' }).then((r) => r.usd)))
      const today = cum[0]
      const prev = cum.slice(1).map((c, i) => c - cum[i])
      if (aiCostSpike(today, prev)) await ctx.up({ kind: 'ai_cost', key: `ai_cost:${ymdIn(tz, t)}`, title: T(ctx)('aiCost', { usd: today.toFixed(2) }), body: T(ctx)('aiCostBody') })
    },
  })

  out.push({
    name: 'decisions',
    async collect(ctx) {
      const list = await listPending(ctx.core)
      if (!list.length) { for (const k of await ctx.openKeys('decisions')) await ctx.down('decisions', k); return }
      await ctx.up({ kind: 'decisions', key: 'decisions:pending', title: T(ctx)('decisions', { n: list.length }), body: list.slice(0, 5).map((d) => `・${d.title}`).join('\n'), fingerprint: list.map((d) => d.id).sort().join(',') })
    },
  })

  out.push({
    name: 'duty_job',
    async collect(ctx) {
      const open = await ctx.core.store.listTasks({ type: 'duty_job_fix', status: ['todo', 'doing'], limit: 50 })
      const keys = new Set<string>()
      for (const t of open) {
        const job = String((t.payload as { job?: string } | null)?.job ?? t.id)
        keys.add(`duty:${job}`)
        await ctx.up({ kind: 'duty_job', key: `duty:${job}`, title: T(ctx)('dutyBroken', { title: t.title.replace(/^(?:修排程：|Fix scheduled job: )/, '') }), body: T(ctx)('dutyBrokenBody') })
      }
      for (const k of await ctx.openKeys('duty_job')) if (!keys.has(k)) await ctx.down('duty_job', k)
    },
  })

  /** 週一（預設）那天：上週七天的 AI 用量＋難度調整建議（只給建議，不自動改）；查失敗就不帶，不擋摘要 */
  async function weeklyAiUsage(ctx: AlertCollectCtx): Promise<string[]> {
    if (o.aiUsage === false) return []
    const tz = ctx.core.project.timezone
    const t = ctx.now.getTime()
    if (wallClock(tz, t).dow !== (o.aiUsage?.weekday ?? 1)) return []
    const until = dayStartIso(tz, t)
    const since = dayStartIso(tz, Date.parse(until) - 7 * 86_400_000 + 3600_000)
    const r = await usageReport(ctx.core.store, { since, until })
    const tips = difficultyTuning(r, { current: ctx.core.project.difficulty, ...(o.aiUsage?.tuning ?? {}) })
    return usageWeeklyLines(r, tips, { label: T(ctx)('lastWeekAi'), locale: ctx.core.project.locale })
  }

  out.push({
    name: 'digest',
    async collect(ctx: AlertCollectCtx) {
      if (!ctx.digestDue) return
      const since = new Date(ctx.now.getTime() - 86_400_000).toISOString()
      const fixed = (await ctx.core.store.listTasks({ status: ['done'], limit: 500 })).filter((t) => (t.finished_at ?? '') >= since && /fix|regression|quality/.test(t.type)).length
      const rel = (await ctx.core.store.listSettings(o.releaseAgent ?? 'dev_pm', 'release:')).map((r) => r.value as { version?: string; pushed_at?: string; status?: string }).filter((r) => r.pushed_at && r.pushed_at >= since && r.status !== 'nothing')
      const lines = [...(o.digestLines ? await o.digestLines(ctx.now).catch(() => [] as string[]) : []), T(ctx)('fixedYesterday', { n: fixed }), rel.length ? T(ctx)('released', { list: rel.map((r) => String(r.version)) }) : T(ctx)('noRelease')]
      lines.push(...(await weeklyAiUsage(ctx).catch(() => [] as string[])))
      const date = ymdIn(ctx.core.project.timezone, ctx.now.getTime())
      await ctx.up({ kind: 'digest', key: `digest:${date}`, title: T(ctx)('digest'), body: lines.join('\n') })
    },
  })

  return out
}
