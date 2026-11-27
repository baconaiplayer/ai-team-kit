/**
 * 老闆通報的規則（純函式）。三級：
 *   urgent 馬上推（半夜也推）｜day 白天推（預設 08:00～23:00 專案時區，夜裡發生的到早上才推）｜digest 每天摘要（預設 08:30）
 *   同一件 1 小時只推一次；恢復時推一則「已恢復」；每一級每個帳號可以各自關。推播只給決定人。
 * 每一則同時是那個帳號 PM 對話時間線裡的一則「通報」訊息（不是另一個收件匣）。
 */
import { wallClock, ymdIn, zonedToUtc } from '../time'

export type AlertLevel = 'urgent' | 'day' | 'digest'
export type AlertPhase = 'alert' | 'update' | 'recovered' | 'info'

export const PUSH_THROTTLE_MS = 3_600_000

export interface AlertClock {
  timezone: string
  /** 白天級：幾點到幾點可以推（含頭不含尾） */
  dayStartHour: number
  dayEndHour: number
  digestHour: number
  digestMinute: number
}
export const DEFAULT_ALERT_CLOCK: Omit<AlertClock, 'timezone'> = { dayStartHour: 8, dayEndHour: 23, digestHour: 8, digestMinute: 30 }

export function isDaytime(c: AlertClock, d: Date): boolean {
  const { h } = wallClock(c.timezone, d.getTime())
  return h >= c.dayStartHour && h < c.dayEndHour
}

/** 什麼時候可以推：urgent／digest 馬上；day 夜裡發生的等到下一個白天開頭 */
export function pushDueAt(c: AlertClock, level: AlertLevel, occurred: Date): Date {
  if (level !== 'day' || isDaytime(c, occurred)) return occurred
  const w = wallClock(c.timezone, occurred.getTime())
  const todayStart = zonedToUtc(c.timezone, w.y, w.m, w.d, c.dayStartHour)
  return new Date(w.h < c.dayStartHour ? todayStart : zonedToUtc(c.timezone, w.y, w.m, w.d + 1, c.dayStartHour))
}

/** 每天摘要：過了摘要時刻、今天還沒發過 */
export function digestDue(c: AlertClock, now: Date, lastDigestDate: string | null): boolean {
  const w = wallClock(c.timezone, now.getTime())
  if (w.h < c.digestHour || (w.h === c.digestHour && w.min < c.digestMinute)) return false
  return lastDigestDate !== ymdIn(c.timezone, now.getTime())
}

export type KindRule = { level: AlertLevel; repeatHourly: boolean; recoverMsg: boolean; label: string }

/** 核心通報種類（專案可以加自己的：createOwnerAlerts({ kinds })） */
export const CORE_ALERT_KINDS: Record<string, KindRule> = {
  site_down: { level: 'urgent', repeatHourly: true, recoverMsg: true, label: '網站掛了' },
  rollback: { level: 'urgent', repeatHourly: false, recoverMsg: true, label: '自動退版' },
  security: { level: 'urgent', repeatHourly: true, recoverMsg: true, label: '資安' },
  high_risk_deploy: { level: 'day', repeatHourly: false, recoverMsg: false, label: '高風險修正上線' },
  worker_down: { level: 'day', repeatHourly: false, recoverMsg: true, label: '地端斷線' },
  ai_cost: { level: 'day', repeatHourly: false, recoverMsg: false, label: 'AI 費用暴增' },
  decisions: { level: 'day', repeatHourly: false, recoverMsg: false, label: '有待確認' },
  duty_job: { level: 'day', repeatHourly: false, recoverMsg: true, label: '排程壞了兩天' },
  task_needs_owner: { level: 'day', repeatHourly: false, recoverMsg: false, label: '任務要老闆處理' },
  digest: { level: 'digest', repeatHourly: false, recoverMsg: false, label: '每天摘要' },
  test: { level: 'urgent', repeatHourly: false, recoverMsg: true, label: '測試' },
}

export type PrevAlert = { id: number; phase: AlertPhase; fingerprint: string | null; occurred_at: string }

/**
 * 收集器說「這件事現在有狀況」時要不要寫一則：
 *   new＝第一次（或上次已恢復）｜update＝內容變了（同一件後續，引用前一則）｜repeat＝還沒恢復、過了 1 小時再提醒一次｜skip
 */
export function decideRaise(prev: PrevAlert | null, fingerprint: string | null, rule: KindRule, now: Date): 'new' | 'update' | 'repeat' | 'skip' {
  if (!prev || prev.phase === 'recovered') return 'new'
  if (fingerprint != null && fingerprint !== prev.fingerprint) return 'update'
  if (rule.repeatHourly && now.getTime() - new Date(prev.occurred_at).getTime() >= PUSH_THROTTLE_MS) return 'repeat'
  return 'skip'
}

/** 收集器說「這件事沒事了」：上一則還開著才寫一則已恢復（不出聲的種類寫一則隱藏的收尾） */
export function decideRecover(prev: PrevAlert | null, rule: KindRule): 'recovered' | 'silent' | 'skip' {
  if (!prev || prev.phase === 'recovered') return 'skip'
  return rule.recoverMsg ? 'recovered' : 'silent'
}

export type Prefs = { urgent: boolean; day: boolean; digest: boolean }
export const DEFAULT_PREFS: Prefs = { urgent: true, day: true, digest: true }

/** 送出時這個人要不要推：關了這一級不推；同一把鍵 1 小時內推過不推（已恢復一定推） */
export function shouldPush(p: { level: AlertLevel; phase: AlertPhase; prefs: Prefs; lastPushedAt: string | null; now: Date }): { push: boolean; reason?: 'pref_off' | 'throttled' | 'silent' } {
  if (p.phase === 'info') return { push: false, reason: 'silent' }
  if (!p.prefs[p.level]) return { push: false, reason: 'pref_off' }
  if (p.phase !== 'recovered' && p.lastPushedAt && p.now.getTime() - new Date(p.lastPushedAt).getTime() < PUSH_THROTTLE_MS) return { push: false, reason: 'throttled' }
  return { push: true }
}

export const AI_COST_SPIKE_RATIO = 3
export const AI_COST_MIN_USD = 1
/** 當天 API 費用有沒有暴增：today > 近 7 天平均 × 3，且至少 US$1（沒有基準時要 US$5 以上） */
export function aiCostSpike(todayUsd: number, prev7: number[]): boolean {
  if (todayUsd < AI_COST_MIN_USD) return false
  const days = prev7.filter((n) => Number.isFinite(n))
  const avg = days.length ? days.reduce((a, b) => a + b, 0) / days.length : 0
  return avg <= 0 ? todayUsd >= AI_COST_MIN_USD * 5 : todayUsd > avg * AI_COST_SPIKE_RATIO
}

/** 自動退版那一則的標題：第 1 次／同一處第 2 次／第 3 次以上 */
export function rollbackTitle(p: { name: string; status: 'done' | 'failed'; nth: number; paused: boolean; reason: string }): string {
  const why = p.reason ? `：${p.reason.slice(0, 40)}` : ''
  if (p.status === 'failed') return `${p.name}該退版但退不回去${why}`
  if (p.nth >= 3) return `${p.name} 24 小時內第 ${p.nth} 次退版${p.paused ? '，自動推版已暫停、改排下一期' : ''}${why}`
  if (p.nth === 2) return `${p.name}同一處 24 小時內第 2 次退版${why}`
  return `${p.name}自動退回上一版${why}`
}

/** 推播內容（點開打開辦公室、PM 對話捲到那則；網址格式由專案決定） */
export function pushPayload(a: { id: number; level: AlertLevel; phase: AlertPhase; title: string; body: string; dedup_key: string }, url: (id: number) => string) {
  const tag = a.phase === 'recovered' ? '已恢復' : a.level === 'digest' ? '摘要' : '通報'
  return { title: `【${tag}】${a.phase === 'recovered' ? a.title.replace(/^已恢復：/, '') : a.title}`.slice(0, 120), body: a.body.slice(0, 300), url: url(a.id), tag: `owner-${a.dedup_key}`.slice(0, 64) }
}
