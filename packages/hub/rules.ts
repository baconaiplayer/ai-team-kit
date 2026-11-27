/**
 * office-hub 的規則（純函式，測試直接打）。門檻都是這裡的常數，改規則改這裡。
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

// ───── 登入限流 ─────
/** 同一帳號連錯幾次鎖住 */
export const ACCOUNT_MAX_FAILS = 5
/** 同一 IP 一分鐘內錯超過幾次封鎖 */
export const IP_MAX_FAILS_PER_MIN = 10
export const LOCK_MS = 15 * 60_000
export const IP_WINDOW_MS = 60_000
export const LOGIN_LOCKED_MESSAGE = '登入失敗次數過多，請 15 分鐘後再試'
export const LOGIN_FAILED_MESSAGE = '帳號或密碼錯誤'

export interface ThrottleState { key: string; fails: number; window_start: string; locked_until: string | null }

export const isLocked = (row: ThrottleState | null, now: number) => !!row?.locked_until && Date.parse(row.locked_until) > now

/** 記一次失敗，回新狀態與「這一次是不是剛被鎖」。帳號：連續次數；IP：一分鐘窗內次數 */
export function recordFailure(row: ThrottleState | null, key: string, now: number): { row: ThrottleState; lockedNow: boolean } {
  const isIp = key.startsWith('ip:')
  let fails = row?.fails ?? 0
  let start = row ? Date.parse(row.window_start) : now
  // 鎖過期之後重新算
  if (row?.locked_until && Date.parse(row.locked_until) <= now) { fails = 0; start = now }
  if (isIp && now - start > IP_WINDOW_MS) { fails = 0; start = now }
  fails += 1
  const lockedNow = isIp ? fails > IP_MAX_FAILS_PER_MIN : fails >= ACCOUNT_MAX_FAILS
  return {
    row: { key, fails: lockedNow ? 0 : fails, window_start: new Date(start).toISOString(), locked_until: lockedNow ? new Date(now + LOCK_MS).toISOString() : (row?.locked_until && Date.parse(row.locked_until) > now ? row.locked_until : null) },
    lockedNow,
  }
}

// ───── 密碼（scrypt，只存雜湊）─────
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }
export const PASSWORD_MIN = 10
export function passwordProblem(pw: string): string | null {
  if (typeof pw !== 'string' || pw.length < PASSWORD_MIN) return `密碼至少 ${PASSWORD_MIN} 個字`
  if (pw.length > 200) return '密碼太長'
  if (/^(.)\1+$/.test(pw)) return '密碼不能全部同一個字'
  return null
}
export function hashPassword(pw: string): string {
  const salt = randomBytes(16)
  const dk = scryptSync(pw, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p })
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${dk.toString('base64url')}`
}
export function verifyPassword(pw: string, stored: string | null): boolean {
  if (!stored) return false
  const [alg, n, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt' || !salt || !hash) return false
  const want = Buffer.from(hash, 'base64url')
  const got = scryptSync(pw, Buffer.from(salt, 'base64url'), want.length, { N: Number(n), r: Number(r), p: Number(p) })
  return got.length === want.length && timingSafeEqual(got, want)
}
/** 帳號不存在時也做一次一樣重的計算（不讓人從回應時間猜帳號在不在） */
export const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'))

// ───── 隨機字串、雜湊、加密 ─────
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url')
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const ipHash = (ip: string, secret: string) => createHmac('sha256', secret).update(`ip:${ip}`).digest('hex').slice(0, 32)

function aesKey(secret: string) { return createHash('sha256').update(`hub-aes:${secret}`).digest() }
export function encryptSecret(plain: string, secret: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', aesKey(secret), iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return `v1.${iv.toString('base64url')}.${ct.toString('base64url')}.${c.getAuthTag().toString('base64url')}`
}
export function decryptSecret(enc: string, secret: string): string {
  const [v, iv, ct, tag] = enc.split('.')
  if (v !== 'v1') throw new Error('看不懂的密文版本')
  const d = createDecipheriv('aes-256-gcm', aesKey(secret), Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8')
}

// ───── 欄位檢查 ─────
export const KEY_RE = /^[a-z0-9][a-z0-9_-]{0,38}$/
export const STYLE_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/
/** 模組預設的樓層風格（辦公室實作認得的名字）；專案可以用自己的（例如匯入的主專案風格） */
export const DEFAULT_STYLES = ['loft', 'studio', 'garden', 'night'] as const
export const FLOOR_MIN = 1
export const FLOOR_MAX = 100

export function floorProblem(f: { key?: unknown; name?: unknown; floor_no?: unknown; style?: unknown; project_key?: unknown }, partial = false): string | null {
  if (!partial || f.key !== undefined) if (typeof f.key !== 'string' || !KEY_RE.test(f.key)) return '代號只能小寫英數與 - _'
  if (!partial || f.name !== undefined) if (typeof f.name !== 'string' || !f.name.trim() || f.name.trim().length > 30) return '名稱 1～30 字'
  if (!partial || f.floor_no !== undefined) { const n = Number(f.floor_no); if (!Number.isInteger(n) || n < FLOOR_MIN || n > FLOOR_MAX) return `樓層要 ${FLOOR_MIN}～${FLOOR_MAX}` }
  if (f.style !== undefined && (typeof f.style !== 'string' || !STYLE_RE.test(f.style))) return '風格只能小寫英數與 - _'
  if (f.project_key !== undefined && f.project_key !== null && (typeof f.project_key !== 'string' || !KEY_RE.test(f.project_key))) return '專案代號格式不對'
  return null
}
export const normalizeUsername = (u: unknown) => (typeof u === 'string' ? u.trim().toLowerCase() : '')

/** 新專案的樓號：大樓從頂樓往下，挑還沒被啟用中樓層用掉的最大號（第一個專案在 100F） */
export function nextFloorNo(used: number[]): number | null {
  const set = new Set(used)
  for (let n = FLOOR_MAX; n >= FLOOR_MIN; n--) if (!set.has(n)) return n
  return null
}
/** 新專案的風格：挑一個大樓裡還沒用過的；都用過就照順序輪 */
export function nextStyle(used: string[], styles: readonly string[] = DEFAULT_STYLES): string {
  return styles.find((s) => !used.includes(s)) ?? styles[used.length % styles.length]
}

// ───── 樓層通行證（給各專案的辦公室資料端點驗：這個人能進這一層）─────
// HMAC-SHA256，金鑰＝那個專案自己的 floor secret；所以 A 專案的金鑰驗不過 B 專案的通行證。
export const FLOOR_TOKEN_TTL_SEC = 600
export interface FloorTokenClaims { v: 1; sub: string; name: string | null; floor: string; project: string; decider: boolean; super: boolean; iat: number; exp: number }

export function signFloorToken(c: Omit<FloorTokenClaims, 'v' | 'iat' | 'exp'>, secret: string, now = Date.now(), ttlSec = FLOOR_TOKEN_TTL_SEC): string {
  const iat = Math.floor(now / 1000)
  const body = Buffer.from(JSON.stringify({ v: 1, ...c, iat, exp: iat + ttlSec })).toString('base64url')
  const sig = createHmac('sha256', `floor-token:${secret}`).update(body).digest('base64url')
  return `hft1.${body}.${sig}`
}
/** 專案端用：驗簽章、到期、樓層／專案對得上才回 claims，否則 null */
export function verifyFloorToken(token: string, secret: string, expect: { project?: string; floor?: string } = {}, now = Date.now()): FloorTokenClaims | null {
  const [v, body, sig] = String(token || '').split('.')
  if (v !== 'hft1' || !body || !sig) return null
  const want = createHmac('sha256', `floor-token:${secret}`).update(body).digest()
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as FloorTokenClaims
    if (c.v !== 1 || c.exp * 1000 <= now) return null
    if (expect.project && c.project !== expect.project) return null
    if (expect.floor && c.floor !== expect.floor) return null
    return c
  } catch { return null }
}

/** 服務金鑰比對（固定時間） */
export function sameSecret(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false
  const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}
