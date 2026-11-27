/** 比對共用密碼（x-cron-secret 等）：長度不同直接不符，相同長度用常數時間比，不從回應時間洩漏猜中幾碼 */
import { timingSafeEqual } from 'node:crypto'

export function secretMatches(got: string | null | undefined, want: string | null | undefined): boolean {
  if (!got || !want) return false
  const a = Buffer.from(got)
  const b = Buffer.from(want)
  return a.length === b.length && timingSafeEqual(a, b)
}
