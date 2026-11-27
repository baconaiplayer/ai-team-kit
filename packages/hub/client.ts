/**
 * 給辦公室（監控中心）用的 hub 用戶端＋斷線退回的規則。辦公室改接 hub 時照這支（docs/office-hub.md 有怎麼接）。
 *
 * 斷線退回（resolveFloors）：
 *   1. hub 回得到 → 用 hub 的清單，同時記住（快取）這一份
 *   2. hub 回 401（session 失效）→ 不退回，請重新登入
 *   3. hub 連不上（網路錯、逾時、5xx）→ 用最後一次記住的清單（最多 CACHE_MAX_AGE_MS），標 stale
 *   4. 連記住的都沒有（或太舊）→ 只給主專案那一層（home），標 stale；主專案那層一定進得去
 *   不管哪一種，主專案那層都保證在清單裡（hub 給的清單沒有也補上）。斷線期間的通行證不更新（各專案端照自己的規則擋）。
 */
import { tr, type Locale } from '../core/i18n'
import { HUB_DEV, HUB_ERRORS } from './messages'

export interface HubFloor {
  key: string; name: string; floor_no: number; style: string; project_key: string | null; can_enter: boolean
  endpoint: string | null; deciders: { username: string; nickname: string | null }[]; is_decider: boolean; floor_token: string | null
}
export interface FloorsResult { floors: HubFloor[]; source: 'hub' | 'cache' | 'home'; stale: boolean; reloginRequired?: boolean }
export interface FloorCache { at: number; floors: HubFloor[] }
export type HubFetchOutcome = { ok: true; floors: HubFloor[] } | { ok: false; status: number | null }

/** 記住的清單最久用多久（工作主機斷線一週內都用最後那份） */
export const CACHE_MAX_AGE_MS = 7 * 24 * 3600_000

export function homeFloorDefault(home: { key: string; name: string; floor_no: number; style: string }): HubFloor {
  return { ...home, project_key: home.key, can_enter: true, endpoint: null, deciders: [], is_decider: false, floor_token: null }
}

const withHome = (floors: HubFloor[], home: HubFloor) => (floors.some((f) => f.key === home.key) ? floors : [home, ...floors]).sort((a, b) => b.floor_no - a.floor_no)

export function resolveFloors(outcome: HubFetchOutcome, cache: FloorCache | null, home: HubFloor, now = Date.now()): { result: FloorsResult; cache: FloorCache | null } {
  if (outcome.ok) {
    const floors = withHome(outcome.floors, home)
    return { result: { floors, source: 'hub', stale: false }, cache: { at: now, floors: outcome.floors.map((f) => ({ ...f, floor_token: null })) } }
  }
  if (outcome.status === 401 || outcome.status === 403) return { result: { floors: [], source: 'hub', stale: false, reloginRequired: true }, cache }
  if (cache && now - cache.at <= CACHE_MAX_AGE_MS) return { result: { floors: withHome(cache.floors, home), source: 'cache', stale: true }, cache }
  return { result: { floors: [home], source: 'home', stale: true }, cache }
}

export interface HubClientOptions {
  baseUrl: string
  /** 辦公室這個用戶端的金鑰（HUB_CLIENT_KEY）：帶了 hub 才相信 x-hub-client-ip（限流照真正使用者的 IP 算） */
  clientKey?: string
  fetch?: typeof fetch
  timeoutMs?: number
  /** 回給人看的錯誤用什麼語言（預設 zh-TW）；hub 回的錯誤照 Accept-Language 換 */
  locale?: Locale
}

export function createHubClient(o: HubClientOptions) {
  const f = o.fetch ?? fetch
  const base = o.baseUrl.replace(/\/$/, '')
  const lc: Locale = o.locale ?? 'zh-TW'
  const headers = (extra: Record<string, string> = {}) => ({ 'Content-Type': 'application/json', 'Accept-Language': lc, ...(o.clientKey ? { 'X-Hub-Client': o.clientKey } : {}), ...extra })
  const signal = () => AbortSignal.timeout(o.timeoutMs ?? 8_000)
  return {
    async login(username: string, password: string, userIp?: string): Promise<{ ok: true; token: string; expiresAt: string; viewer: { username: string; nickname: string | null; isSuper: boolean } } | { ok: false; status: number | null; error: string }> {
      try {
        const res = await f(`${base}/api/login`, { method: 'POST', headers: headers(userIp ? { 'X-Hub-Client-Ip': userIp } : {}), body: JSON.stringify({ username, password, mode: 'token' }), signal: signal() })
        const j = (await res.json().catch(() => ({}))) as Record<string, unknown>
        if (!res.ok) return { ok: false, status: res.status, error: String(j.error ?? tr(HUB_DEV, lc)('hubStatus', { s: res.status })) }
        return { ok: true, token: String(j.token), expiresAt: String(j.expires_at), viewer: j.viewer as never }
      } catch { return { ok: false, status: null, error: tr(HUB_ERRORS, lc)('cantReachHub') } }
    },
    async floors(token: string): Promise<HubFetchOutcome> {
      try {
        const res = await f(`${base}/api/floors`, { headers: headers({ Authorization: `Bearer ${token}` }), cache: 'no-store', signal: signal() } as RequestInit)
        if (!res.ok) return { ok: false, status: res.status }
        const j = (await res.json()) as { floors: HubFloor[] }
        return { ok: true, floors: j.floors }
      } catch { return { ok: false, status: null } }
    },
    async logout(token: string) {
      try { await f(`${base}/api/logout`, { method: 'POST', headers: headers({ Authorization: `Bearer ${token}` }), signal: signal() }) } catch { /* 斷線也算登出（session 到期自然失效） */ }
    },
  }
}
