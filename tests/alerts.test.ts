/**
 * 老闆通報＋手機推播：三級（馬上／白天／每天摘要）、去重一小時、恢復推已恢復、每級可關、只推給決定人、
 * 推播接頭注入（沒接＝測試模式只記 payload）、核心來源（網站掛、退版、資安、地端斷線、AI 費用、待確認、排程壞兩天、摘要）。
 */
import { describe, expect, it } from 'vitest'
import { alerts as A, coreAlertSources, createOwnerAlerts, type PushSender } from '../packages/core'
import { forEachStore } from './helpers/harness'
import { setup } from './helpers/setup'

const clock: A.AlertClock = { timezone: 'Asia/Taipei', ...A.DEFAULT_ALERT_CLOCK }
const tw = (s: string) => new Date(`${s}+08:00`)

describe('通報規則', () => {
  it('白天級夜裡發生的等到早上 08:00；urgent 馬上', () => {
    expect(A.pushDueAt(clock, 'day', tw('2026-11-12T23:30:00')).toISOString()).toBe(tw('2026-11-13T08:00:00').toISOString())
    expect(A.pushDueAt(clock, 'day', tw('2026-11-12T03:00:00')).toISOString()).toBe(tw('2026-11-12T08:00:00').toISOString())
    expect(A.pushDueAt(clock, 'day', tw('2026-11-12T12:00:00')).toISOString()).toBe(tw('2026-11-12T12:00:00').toISOString())
    expect(A.pushDueAt(clock, 'urgent', tw('2026-11-12T03:00:00')).toISOString()).toBe(tw('2026-11-12T03:00:00').toISOString())
    expect(A.pushDueAt({ ...clock, timezone: 'Europe/London' }, 'day', new Date('2026-11-12T23:30:00Z')).toISOString()).toBe('2026-11-13T08:00:00.000Z')
  })
  it('每天摘要一天一次、過了 08:30 才發', () => {
    expect(A.digestDue(clock, tw('2026-11-12T08:29:00'), null)).toBe(false)
    expect(A.digestDue(clock, tw('2026-11-12T08:31:00'), null)).toBe(true)
    expect(A.digestDue(clock, tw('2026-11-12T09:00:00'), '2026-11-12')).toBe(false)
  })
  it('去重、內容變了寫後續、還沒恢復一小時再提醒、恢復', () => {
    const r = A.CORE_ALERT_KINDS.site_down
    const prev = { id: 1, phase: 'alert' as const, fingerprint: 'a', occurred_at: '2026-11-12T00:00:00Z' }
    expect(A.decideRaise(null, null, r, new Date())).toBe('new')
    expect(A.decideRaise(prev, 'a', r, new Date('2026-11-12T00:30:00Z'))).toBe('skip')
    expect(A.decideRaise(prev, 'b', r, new Date('2026-11-12T00:30:00Z'))).toBe('update')
    expect(A.decideRaise(prev, 'a', r, new Date('2026-11-12T01:00:00Z'))).toBe('repeat')
    expect(A.decideRaise(prev, 'a', A.CORE_ALERT_KINDS.rollback, new Date('2026-11-12T05:00:00Z'))).toBe('skip')
    expect(A.decideRecover(prev, r)).toBe('recovered')
    expect(A.decideRecover(prev, A.CORE_ALERT_KINDS.ai_cost)).toBe('silent')
    expect(A.decideRecover({ ...prev, phase: 'recovered' }, r)).toBe('skip')
  })
  it('要不要推：關了這一級不推、一小時內推過不推、已恢復一定推', () => {
    const now = new Date('2026-11-12T01:00:00Z')
    expect(A.shouldPush({ level: 'day', phase: 'alert', prefs: { ...A.DEFAULT_PREFS, day: false }, lastPushedAt: null, now }).reason).toBe('pref_off')
    expect(A.shouldPush({ level: 'urgent', phase: 'update', prefs: A.DEFAULT_PREFS, lastPushedAt: '2026-11-12T00:30:00Z', now }).reason).toBe('throttled')
    expect(A.shouldPush({ level: 'urgent', phase: 'recovered', prefs: A.DEFAULT_PREFS, lastPushedAt: '2026-11-12T00:30:00Z', now }).push).toBe(true)
    expect(A.aiCostSpike(10, [1, 1, 1])).toBe(true)
    expect(A.aiCostSpike(0.5, [0.01])).toBe(false)
    expect(A.rollbackTitle({ name: '網站', status: 'done', nth: 3, paused: true, reason: '' })).toMatch(/第 3 次退版，自動推版已暫停/)
  })
})

describe('webPushSender', () => {
  it('VAPID 從專案設定、410 算失效', async () => {
    const calls: unknown[] = []
    const webpush = { setVapidDetails: (...a: unknown[]) => { calls.push(a) }, sendNotification: async (sub: { endpoint: string }) => { if (sub.endpoint.endsWith('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 }); return {} } }
    const p = A.webPushSender({ webpush, vapid: { subject: 'mailto:owner@example.test', publicKey: 'pub', privateKey: 'priv' } })
    expect(calls).toEqual([['mailto:owner@example.test', 'pub', 'priv']])
    const pl = { title: 't', body: 'b', url: '/', tag: 'x' }
    expect(await p.send({ endpoint: 'https://p/ok', keys: {} }, pl, { urgent: true })).toEqual({ ok: true })
    expect(await p.send({ endpoint: 'https://p/gone', keys: {} }, pl, { urgent: false })).toMatchObject({ ok: false, gone: true })
  })
})

function fakePusher() {
  const sent: { endpoint: string; title: string }[] = []
  const p: PushSender = {
    async send(sub, payload) {
      if (sub.endpoint.includes('gone')) return { ok: false, gone: true, error: '410 gone' }
      sent.push({ endpoint: sub.endpoint, title: payload.title })
      return { ok: true }
    },
  }
  return { p, sent }
}

forEachStore((make) => {
  describe('createOwnerAlerts', () => {
    async function rig(o: { pusher?: boolean; sources?: Parameters<typeof createOwnerAlerts>[0]['sources'] } = {}) {
      let t = tw('2026-11-12T12:00:00').getTime()
      const s = await setup({}, {}, { harness: await make(), now: () => new Date(t) })
      await s.h.setFlag('owner_alerts', true)
      await s.h.setFlag('owner_push', true)
      const fp = fakePusher()
      const al = createOwnerAlerts({ core: s.core, pusher: o.pusher === false ? undefined : fp.p, sources: o.sources, now: () => new Date(t) })
      return { ...s, al, fp, setNow: (x: Date) => { t = x.getTime() } }
    }

    it('寫通報、只推給決定人、每人每級可關、失效訂閱標掉、一小時內同一件不重推、恢復推已恢復', async () => {
      const r = await rig()
      await r.al.subscribe({ username: 'owner_a', endpoint: 'https://push/a', keys: { p256dh: 'x', auth: 'y' } })
      await r.al.subscribe({ username: 'owner_b', endpoint: 'https://push/gone', keys: {} })
      await expect(r.al.subscribe({ username: 'stranger', endpoint: 'https://push/s', keys: {} })).rejects.toThrow()
      await r.al.raise({ kind: 'site_down', key: 'site:web', title: '首頁打不開', fingerprint: 'a' })
      expect((await r.al.raise({ kind: 'site_down', key: 'site:web', title: '首頁打不開', fingerprint: 'a' })).action).toBe('skip')
      const d1 = await r.al.dispatch()
      expect(d1).toMatchObject({ due: 1, sent: 1, mode: 'sent' })
      expect(r.fp.sent.map((x) => x.title)).toEqual(['【通報】首頁打不開'])
      expect(await r.store.listPushSubs(['owner_b'])).toHaveLength(0) // 410 → 失效
      // 內容變了：寫後續、但一小時內不重推
      await r.al.raise({ kind: 'site_down', key: 'site:web', title: '首頁打不開（後台也掛）', fingerprint: 'b' })
      await r.al.dispatch()
      expect(r.fp.sent).toHaveLength(1)
      // 恢復：一定推
      expect(await r.al.resolve('site_down', 'site:web')).toBe('recovered')
      await r.al.dispatch()
      expect(r.fp.sent.at(-1)?.title).toBe('【已恢復】首頁打不開（後台也掛）')
      // 關掉 urgent 就不推
      await r.al.savePrefs('owner_a', { urgent: false })
      await r.al.raise({ kind: 'security', key: 'sec:x', title: '資料權限被關' })
      await r.al.dispatch()
      expect(r.fp.sent).toHaveLength(2)
      // PM 對話時間線：只有決定人看得到，引用前一則
      const v = await r.al.listFor('owner_a')
      expect(v[0].title).toBe('資料權限被關')
      expect(v.find((x) => x.phase === 'recovered')?.refers_title).toMatch(/首頁打不開/)
      expect(await r.al.listFor('stranger')).toEqual([])
      expect(await r.al.markRead('owner_a', [v[0].id])).toBe(1)
      expect((await r.al.listFor('owner_a'))[0].read).toBe(true)
      expect((await r.al.recentForPm('owner_a', 2))).toHaveLength(2)
    })

    it('沒接推播接頭＝測試模式只記 payload；白天級夜裡發生、早上前恢復就整件不推', async () => {
      const r = await rig({ pusher: false })
      await r.al.subscribe({ username: 'owner_a', endpoint: 'https://push/a', keys: {} })
      r.setNow(tw('2026-11-12T23:30:00'))
      await r.al.raise({ kind: 'worker_down', key: 'worker:heartbeat', title: '地端斷線' })
      expect((await r.al.dispatch()).due).toBe(0) // 還沒到 08:00
      await r.al.resolve('worker_down', 'worker:heartbeat')
      r.setNow(tw('2026-11-13T08:05:00'))
      await r.al.dispatch()
      const rows = await r.store.listAlerts({ dedupKey: 'worker:heartbeat', order: 'asc' })
      expect(rows.map((x) => (x.push_result as { reason?: string }).reason)).toEqual(['resolved_before_push', 'resolved_before_push'])
      await r.al.raise({ kind: 'test', key: 'test:1', title: '測試' })
      await r.al.dispatch()
      const pr = (await r.store.listAlerts({ dedupKey: 'test:1' }))[0].push_result as { mode: string; payload?: { url: string } }
      expect(pr.mode).toBe('test')
      expect(pr.payload?.url).toMatch(/^\/office\?pm=alert:\d+$/)
    })

    it('核心來源：網站掛、地端斷線、排程壞兩天、每天摘要一天一次；開關關著不收集', async () => {
      let down = true
      const fetch = async () => (down ? { status: 503 } : { status: 200 })
      const r = await rig({ sources: coreAlertSources({ siteUrls: [{ key: 'home', url: 'https://example.test/', title: '首頁' }], fetch, security: async () => [], digestLines: async () => ['昨天營收 0'] }) })
      await r.store.setSetting('system', 'local_heartbeat', { at: tw('2026-11-12T11:30:00').toISOString() }, 'local')
      r.setNow(tw('2026-11-12T12:00:00'))
      const o1 = await r.al.run()
      expect(o1.raised.sort()).toEqual(['digest:2026-11-12:new', 'site:home:new', 'worker:heartbeat:new']) // 今天的摘要還沒發過
      down = false
      await r.store.setSetting('system', 'local_heartbeat', { at: tw('2026-11-12T12:09:00').toISOString() }, 'local')
      r.setNow(tw('2026-11-12T12:10:00'))
      const o2 = await r.al.run()
      expect(o2.resolved.sort()).toEqual(['site:home:recovered', 'worker:heartbeat:recovered'])
      // 排程壞兩天
      await r.h.ensureRoleRows(['cto'])
      await r.core.createTask({ createdBy: 'ops', assignee: 'cto', type: 'duty_job_fix', title: '修排程：備份（兩天沒恢復）', payload: { job: 'backup' } })
      expect((await r.al.run()).raised).toEqual(['duty:backup:new'])
      // 摘要：明天 08:31 一次
      r.setNow(tw('2026-11-13T08:31:00'))
      expect((await r.al.run()).raised).toContain('digest:2026-11-13:new')
      expect((await r.al.run()).raised).not.toContain('digest:2026-11-13:new')
      const dg = (await r.store.listAlerts({ kind: 'digest' }))[0]
      expect(dg.body).toContain('昨天營收 0')
      await r.h.setFlag('owner_alerts', false)
      down = true
      expect((await r.al.run()).raised).toEqual([])
    })
  })
})
