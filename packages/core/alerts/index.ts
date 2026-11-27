/**
 * 老闆通報＋手機推播：寫通報、送推播、給 PM 對話時間線讀。規則在 ./rules.ts、核心來源在 ./sources.ts。
 *
 *   const alerts = createOwnerAlerts({ core, pusher: webPushSender({ webpush, vapid }), sources: coreAlertSources({ ... }) })
 *   await alerts.run()                 // 排程（每 10 分鐘）：跑每個來源 → 寫通報 → 送到點的
 *   await alerts.raise({ kind, key, title })  // 專案程式自己有狀況時直接寫（例：高風險修正上線）
 *   await alerts.listFor('owner_a')    // PM 對話時間線（新的在前，跟 pm_commands 照時間穿插）
 *
 * 只推給決定人（project.deciders）。開關：owner_alerts（收集與寫）、owner_push（真的送；關著或沒接 pusher＝只記 payload＝測試模式）。
 * 推播接頭是注入的（PushSender）；模組帶一個 Web Push 版（webPushSender），VAPID 由專案設定、web-push 套件由專案自己裝。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import { featureFlagOn } from '../flags'
import type { OwnerAlertRow, PushSubRow } from '../store/types'
import { ymdIn } from '../time'
import {
  coreAlertKinds, DEFAULT_ALERT_CLOCK, DEFAULT_PREFS, STILL_PREFIX, decideRaise, decideRecover, digestDue, pushDueAt, pushPayload, shouldPush,
  type AlertClock, type AlertLevel, type AlertPhase, type KindRule, type Prefs,
} from './rules'
import { tr } from '../i18n'
import { M } from './messages'

export * from './rules'
export { coreAlertSources, type CoreSourceOptions } from './sources'

export type PushResult = { ok: true } | { ok: false; gone?: boolean; error: string }
/** 推播接頭：送一則給一個訂閱 */
export interface PushSender {
  send(sub: Pick<PushSubRow, 'endpoint' | 'keys'>, payload: { title: string; body: string; url: string; tag: string }, opts: { urgent: boolean }): Promise<PushResult>
}

/** Web Push 版（web-push 套件由專案自己裝、傳進來；VAPID 從專案設定） */
export function webPushSender(o: { webpush: { setVapidDetails(s: string, pub: string, priv: string): void; sendNotification(sub: unknown, body: string, opts?: unknown): Promise<unknown> }; vapid: { subject: string; publicKey: string; privateKey: string } }): PushSender {
  o.webpush.setVapidDetails(o.vapid.subject, o.vapid.publicKey, o.vapid.privateKey)
  return {
    async send(sub, payload, opts) {
      try {
        await o.webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), { TTL: opts.urgent ? 6 * 3600 : 12 * 3600, urgency: opts.urgent ? 'high' : 'normal' })
        return { ok: true }
      } catch (e) {
        const status = (e as { statusCode?: number })?.statusCode
        return { ok: false, gone: status === 404 || status === 410, error: `${status ?? ''} ${(e instanceof Error ? e.message : String(e)).slice(0, 160)}`.trim() }
      }
    },
  }
}

export interface RaiseInput { kind: string; key: string; title: string; body?: string; fingerprint?: string | null; level?: AlertLevel; meta?: Record<string, unknown>; now?: Date }

/** 收集器拿到的工具：有狀況叫 up、沒事叫 down（同一把鍵自動去重、恢復、提醒） */
export interface AlertCollectCtx {
  core: AgentCore
  now: Date
  up(i: Omit<RaiseInput, 'now'>): Promise<void>
  down(kind: string, key: string, title?: string, body?: string): Promise<void>
  /** 這一種還開著（沒恢復）的鍵，判斷哪些要收尾 */
  openKeys(kind: string): Promise<string[]>
  /** 每天摘要：只在到點那一場是 true */
  digestDue: boolean
}
export interface AlertSource { name: string; collect(ctx: AlertCollectCtx): Promise<void> }

export interface OwnerAlertsOptions {
  core: AgentCore
  pusher?: PushSender
  sources?: AlertSource[]
  /** 專案加的通報種類（或改核心種類的級別） */
  kinds?: Record<string, KindRule>
  clock?: Partial<Omit<AlertClock, 'timezone'>>
  /** 推播點開的網址，預設 /office?pm=alert:<id> */
  url?: (id: number) => string
  now?: () => Date
}

export type AlertView = Pick<OwnerAlertRow, 'id' | 'level' | 'kind' | 'phase' | 'title' | 'body' | 'refers_to' | 'occurred_at'> & { read: boolean; refers_title: string | null }

export function createOwnerAlerts(o: OwnerAlertsOptions) {
  const core = o.core
  const store = core.store
  const now = o.now ?? (() => new Date())
  const recipients = [...core.project.deciders]
  const lang = core.project.locale
  const tx = tr(M, lang)
  const kinds = { ...coreAlertKinds(lang), ...(o.kinds ?? {}) }
  const ruleOf = (kind: string): KindRule => kinds[kind] ?? { level: 'day', repeatHourly: false, recoverMsg: false, label: kind }
  const clock: AlertClock = { timezone: core.project.timezone, ...DEFAULT_ALERT_CLOCK, ...(o.clock ?? {}) }
  const url = o.url ?? ((id: number) => `/office?pm=alert:${id}`)

  async function latest(key: string) {
    return (await store.listAlerts({ dedupKey: key.slice(0, 200), limit: 1 }))[0] ?? null
  }
  const rootOf = (a: OwnerAlertRow) => Number((a.meta as { root_id?: number })?.root_id ?? a.id)

  async function insert(i: RaiseInput & { phase: AlertPhase; refersTo: number | null; rootId: number | null; hidden?: boolean; level?: AlertLevel }) {
    const t = i.now ?? now()
    const level = i.level ?? ruleOf(i.kind).level
    const row = await store.insertAlert({
      level, kind: i.kind, dedup_key: i.key.slice(0, 200), phase: i.phase, title: i.title.slice(0, 200), body: (i.body ?? '').slice(0, 2000),
      refers_to: i.refersTo, fingerprint: i.fingerprint ?? null, recipients, occurred_at: t.toISOString(), push_due_at: pushDueAt(clock, level, t).toISOString(),
      meta: { ...(i.meta ?? {}), ...(i.rootId ? { root_id: i.rootId } : {}), ...(i.hidden ? { hidden: true } : {}) },
      ...(i.hidden ? { pushed_at: t.toISOString(), push_result: { mode: 'silent' } } : {}),
    })
    if (!i.rootId) await store.updateAlert(row.id, { meta: { ...row.meta, root_id: row.id } })
    return row
  }

  /** 這件事現在有狀況（同一把鍵：第一次寫、內容變了寫後續、還沒恢復 1 小時再提醒；其餘不寫） */
  async function raise(i: RaiseInput): Promise<{ action: string; alert?: OwnerAlertRow }> {
    const prev = await latest(i.key)
    const action = decideRaise(prev, i.fingerprint ?? null, ruleOf(i.kind), i.now ?? now())
    if (action === 'skip') return { action }
    const isNew = action === 'new'
    const title = action === 'repeat' ? tx('stillDown', { title: i.title }) : i.title
    return { action, alert: await insert({ ...i, title, phase: isNew ? 'alert' : 'update', refersTo: isNew ? null : prev!.id, rootId: isNew ? null : rootOf(prev!) }) }
  }

  /** 這件事沒事了：上一則還開著就寫一則「已恢復」（引用前一則）；不出聲的種類寫一則隱藏的收尾 */
  async function resolve(kind: string, key: string, title?: string, body?: string, at = now()): Promise<string> {
    const prev = await latest(key)
    const action = decideRecover(prev, ruleOf(kind))
    if (action === 'skip') return action
    await insert({ kind, key, title: title ?? tx('recovered', { title: prev!.title.replace(STILL_PREFIX, '') }), body: body ?? '', level: prev!.level, phase: 'recovered', refersTo: prev!.id, rootId: rootOf(prev!), hidden: action === 'silent', now: at })
    return action
  }

  async function openKeys(kind: string, sinceDays = 14): Promise<string[]> {
    const rows = await store.listAlerts({ kind, since: new Date(now().getTime() - sinceDays * 86_400_000).toISOString(), order: 'asc', limit: 1000 })
    const last = new Map<string, string>()
    for (const r of rows) last.set(r.dedup_key, r.phase)
    return [...last].filter(([, p]) => p !== 'recovered').map(([k]) => k)
  }

  async function prefsOf(username: string): Promise<Prefs> {
    const p = await store.getAlertPrefs(username)
    return p ? { urgent: p.urgent, day: p.day, digest: p.digest } : { ...DEFAULT_PREFS }
  }
  async function savePrefs(username: string, p: Partial<Prefs>): Promise<Prefs> {
    const cur = await prefsOf(username)
    const next = { urgent: p.urgent ?? cur.urgent, day: p.day ?? cur.day, digest: p.digest ?? cur.digest }
    await store.saveAlertPrefs({ username, ...next })
    return next
  }

  async function lastPushedTo(key: string, username: string, beforeId: number): Promise<string | null> {
    for (const r of await store.listAlerts({ dedupKey: key, beforeId, pushed: true, limit: 10 })) {
      const pr = r.push_result as { sent?: Record<string, number>; mode?: string } | null
      if ((pr?.sent?.[username] ?? 0) > 0 || (pr?.mode === 'test' && pr?.sent?.[username] != null)) return r.pushed_at
    }
    return null
  }

  /**
   * 送出到點的通報。owner_push 關著或沒接 pusher＝測試模式：照常判斷，只把 payload 記進 push_result、不真的推。
   * 白天級夜裡寫的那則，到早上前已經恢復了就整件不推（PM 對話照樣看得到）。
   */
  async function dispatch(opts: { dryRun?: boolean } = {}) {
    const t = now()
    const rows = await store.listAlerts({ dueBy: t.toISOString(), order: 'asc', limit: 50 })
    if (!rows.length) return { due: 0, sent: 0, mode: 'idle' as const }
    const live = !!o.pusher && (await featureFlagOn(store, 'owner_push'))
    const mode = live ? 'sent' : 'test'
    const subs = await store.listPushSubs(recipients)
    let sentTotal = 0
    const skip = async (a: OwnerAlertRow, reason: string) => { if (!opts.dryRun) await store.updateAlert(a.id, { pushed_at: t.toISOString(), push_result: { mode: 'skipped', reason } }) }
    for (const a of rows) {
      if (a.level === 'day' && a.phase !== 'recovered' && (await store.listAlerts({ dedupKey: a.dedup_key, afterId: a.id, phase: 'recovered', limit: 1 })).length) { await skip(a, 'resolved_before_push'); continue }
      if (a.phase === 'recovered' && a.refers_to) {
        const ref = (await store.listAlerts({ id: a.refers_to, limit: 1 }))[0]
        if ((ref?.push_result as { reason?: string } | null)?.reason === 'resolved_before_push') { await skip(a, 'resolved_before_push'); continue }
      }
      const payload = pushPayload(a, url, lang)
      const sent: Record<string, number> = {}, skipped: Record<string, string> = {}, errs: string[] = []
      for (const u of a.recipients) {
        const d = shouldPush({ level: a.level, phase: a.phase, prefs: await prefsOf(u), lastPushedAt: await lastPushedTo(a.dedup_key, u, a.id), now: t })
        if (!d.push) { skipped[u] = d.reason!; continue }
        const mine = subs.filter((s) => s.username === u)
        if (!mine.length) { skipped[u] = 'no_subscription'; continue }
        if (!live) { sent[u] = 0; continue }
        let n = 0
        for (const s of mine) {
          const r = await o.pusher!.send(s, payload, { urgent: a.level === 'urgent' })
          if (r.ok) { n++; await store.updatePushSub(s.id, { last_used_at: t.toISOString(), fail_reason: null }) }
          else { errs.push(r.error); await store.updatePushSub(s.id, r.gone ? { failed_at: t.toISOString(), fail_reason: r.error } : { fail_reason: r.error }) }
        }
        sent[u] = n
        sentTotal += n
      }
      if (!opts.dryRun) await store.updateAlert(a.id, { pushed_at: t.toISOString(), push_result: toJson({ mode, sent, skipped, ...(mode === 'test' ? { payload } : {}), ...(errs.length ? { errors: errs.slice(0, 5) } : {}) }) })
    }
    return { due: rows.length, sent: sentTotal, mode }
  }

  /** 排程（每 10 分鐘）：跑每個來源、寫通報、送出。開關 owner_alerts 關著只送已經寫好的 */
  async function run(opts: { dryRun?: boolean } = {}) {
    const t = now()
    const out = { raised: [] as string[], resolved: [] as string[], errors: [] as string[], dispatched: null as Awaited<ReturnType<typeof dispatch>> | null }
    if (await featureFlagOn(store, 'owner_alerts')) {
      const lastDigest = ((await store.getSetting('system', 'owner_alerts_digest'))?.value as { date?: string } | null)?.date ?? null
      const isDigest = digestDue(clock, t, lastDigest)
      const ctx: AlertCollectCtx = {
        core, now: t, digestDue: isDigest, openKeys: (k) => openKeys(k),
        up: async (i) => { const r = await raise({ ...i, now: t }); if (r.action !== 'skip') out.raised.push(`${i.key}:${r.action}`) },
        down: async (kind, key, title, body) => { const r = await resolve(kind, key, title, body, t); if (r !== 'skip') out.resolved.push(`${key}:${r}`) },
      }
      for (const s of o.sources ?? []) {
        try { await s.collect(ctx) } catch (e) { out.errors.push(tx('sourceError', { name: s.name, msg: (e as Error).message.slice(0, 120) })) }
      }
      if (isDigest) await store.setSetting('system', 'owner_alerts_digest', { date: ymdIn(clock.timezone, t.getTime()) }, 'owner_alerts')
    }
    out.dispatched = await dispatch(opts)
    return out
  }

  /** 這個帳號的通報（新的在前；隱藏的收尾不列）。PM 對話時間線跟 pm_commands 照時間穿插 */
  async function listFor(username: string, q: { since?: string; before?: string; id?: number; limit?: number } = {}): Promise<AlertView[]> {
    if (!recipients.includes(username)) return []
    const rows = (await store.listAlerts({ recipient: username, id: q.id, since: q.since, before: q.before, limit: q.since ? 500 : Math.min(200, q.limit ?? 50) })).filter((r) => !(r.meta as { hidden?: boolean })?.hidden)
    const refIds = [...new Set(rows.map((r) => r.refers_to).filter((x): x is number => !!x))]
    const refs = new Map<number, string>()
    for (const id of refIds) { const r = (await store.listAlerts({ id, limit: 1 }))[0]; if (r) refs.set(id, r.title) }
    return rows.map((r) => ({ id: r.id, level: r.level, kind: r.kind, phase: r.phase, title: r.title, body: r.body, refers_to: r.refers_to, occurred_at: r.occurred_at, read: (r.read_by ?? []).includes(username), refers_title: r.refers_to ? refs.get(r.refers_to) ?? null : null }))
  }

  async function markRead(username: string, ids: number[]): Promise<number> {
    let n = 0
    for (const id of ids.slice(0, 200)) {
      const a = (await store.listAlerts({ id, recipient: username, limit: 1 }))[0]
      if (!a || a.read_by.includes(username)) continue
      await store.updateAlert(id, { read_by: [...a.read_by, username] })
      n++
    }
    return n
  }

  /** PM 當背景：近 7 天這個帳號看得到的通報，最多 n 則，舊的在前 */
  async function recentForPm(username: string, n = 5) {
    const rows = await listFor(username, { since: new Date(now().getTime() - 7 * 86_400_000).toISOString() })
    return rows.slice(0, n).reverse().map((r) => ({ text: tx('tagged', { tag: tx('tagAlert'), title: r.title }), reply: r.body.slice(0, 400), at: r.occurred_at }))
  }

  const subscribe = async (p: { username: string; endpoint: string; keys: Record<string, unknown>; ua?: string | null }) => {
    if (!recipients.includes(p.username)) throw new Error(tx('onlyDeciders'))
    return store.upsertPushSub({ username: p.username, endpoint: p.endpoint, keys: p.keys, user_agent: p.ua?.slice(0, 300) ?? null })
  }

  return { raise, resolve, openKeys, dispatch, run, listFor, markRead, recentForPm, prefsOf, savePrefs, subscribe, unsubscribe: (u: string, endpoint: string) => store.deletePushSub(u, endpoint), ruleOf, recipients }
}

export type OwnerAlerts = ReturnType<typeof createOwnerAlerts>
