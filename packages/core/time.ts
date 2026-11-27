/**
 * 時區小工具：今天、這個月、整點窗都照專案時區算（defineProject({ timezone })，預設 Asia/Taipei）。純函式。
 */

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string) {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    fmtCache.set(tz, f)
  }
  return f
}

/** 那一刻在 tz 的牆上時間 */
export function wallClock(tz: string, ms: number): { y: number; m: number; d: number; h: number; min: number; s: number; dow: number } {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  const y = Number(p.year), m = Number(p.month), d = Number(p.day)
  return { y, m, d, h: Number(p.hour), min: Number(p.minute), s: Number(p.second), dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
}

/** tz 在那一刻比 UTC 快幾毫秒 */
export function tzOffsetMs(tz: string, ms: number): number {
  const w = wallClock(tz, ms)
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(ms / 1000) * 1000
}

/** tz 的牆上時間 → UTC 毫秒 */
export function zonedToUtc(tz: string, y: number, m: number, d: number, h = 0, min = 0): number {
  const guess = Date.UTC(y, m - 1, d, h, min)
  let t = guess - tzOffsetMs(tz, guess)
  t = guess - tzOffsetMs(tz, t)
  return t
}

const pad = (n: number) => String(n).padStart(2, '0')

/** tz 的日期 YYYY-MM-DD */
export function ymdIn(tz: string, ms: number): string {
  const w = wallClock(tz, ms)
  return `${w.y}-${pad(w.m)}-${pad(w.d)}`
}

/** tz 今天 00:00 的 ISO */
export function dayStartIso(tz: string, ms: number): string {
  const w = wallClock(tz, ms)
  return new Date(zonedToUtc(tz, w.y, w.m, w.d)).toISOString()
}

/** tz 這個月 1 號 00:00 的 ISO */
export function monthStartIso(tz: string, ms: number): string {
  const w = wallClock(tz, ms)
  return new Date(zonedToUtc(tz, w.y, w.m, 1)).toISOString()
}

/** tz 這週一的日期 YYYY-MM-DD */
export function mondayIn(tz: string, ms: number): string {
  const w = wallClock(tz, ms)
  const back = (w.dow + 6) % 7
  const t = Date.UTC(w.y, w.m - 1, w.d) - back * 86_400_000
  return new Date(t).toISOString().slice(0, 10)
}

export type RecordWindow = 'hour' | '6h' | 'day'

/** recordWork 彙總窗的起點（tz 的整點、六小時、一天） */
export function windowStartIso(tz: string, win: RecordWindow, ms: number): string {
  const w = wallClock(tz, ms)
  const h = win === 'hour' ? w.h : win === '6h' ? w.h - (w.h % 6) : 0
  return new Date(zonedToUtc(tz, w.y, w.m, w.d, h)).toISOString()
}
