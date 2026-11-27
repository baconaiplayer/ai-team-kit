/**
 * office-hub 的 HTTP（純 Node http，不用框架）。路由：
 *
 *   GET  /                       管理畫面（ui.ts）；GET /setup?t=…  設定密碼畫面
 *   GET  /healthz                { ok }
 *   POST /api/login              {username,password,mode?:'token'} → 設 cookie（畫面）或回 token（辦公室伺服器端用）
 *   POST /api/logout             登出（cookie 或 Bearer）
 *   POST /api/setup              {token,password} 一次性連結設密碼
 *   GET  /api/me                 { viewer }
 *   GET  /api/floors             這個人能進的樓層、每層資料端點、決定人、樓層通行證
 *   GET  /api/admin/state        樓層、專案、帳號×樓層、決定人（超管）
 *   POST /api/admin/floors       新增樓層　　PATCH /api/admin/floors/<key>  改樓層
 *   POST /api/admin/accounts     新增帳號（回一次性連結）　PATCH /api/admin/accounts/<id>  改暱稱／超管／停用
 *   POST /api/admin/accounts/<id>/setup-link   重發一次性連結
 *   PATCH /api/admin/access      {account_id,floor_key,allow}　　PATCH /api/admin/deciders {account_id,floor_key,on}
 *   GET  /api/admin/audit        稽核紀錄
 *   POST /api/projects/register  專案登記（Authorization: Bearer <HUB_SERVICE_KEY>，init 用）
 *
 * 防護：cookie 只 HttpOnly＋SameSite=Lax；用 cookie 的寫入一定要 application/json（擋表單跨站送出）、有 Origin 就要同源；
 * 只相信設定的來源給的使用者 IP（Cloudflare 的 cf-connecting-ip，或帶對 X-Hub-Client 金鑰的辦公室伺服器）；請求本體上限 64KB。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Hub, Viewer } from './service'
import { HubError } from './store/types'
import { sameSecret } from './rules'
import { adminPage, setupPage } from './ui'
import type { Locale } from '../core/i18n'
import { hubErrorText, localeFromAcceptLanguage } from './messages'

export interface HttpOptions {
  hub: Hub
  /** 專案登記用的服務金鑰（HUB_SERVICE_KEY） */
  serviceKey: string
  /** 辦公室伺服器的用戶端金鑰（HUB_CLIENT_KEY）；有帶對才相信 X-Hub-Client-Ip */
  clientKey?: string
  /** 'cloudflare'＝相信 cf-connecting-ip（經 Tunnel 進來）；'none'＝只看連線位址 */
  trustProxy?: 'cloudflare' | 'none'
  /** 對外網址是 https（cookie 加 Secure） */
  secureCookie?: boolean
  cookieName?: string
  /** 專案登記預設只收工作主機本機；true＝經 Tunnel 也收（不建議） */
  allowRemoteRegister?: boolean
  /** 畫面與錯誤訊息的語言；不給＝看瀏覽器的 Accept-Language，認不得用 zh-TW */
  locale?: Locale
}

const MAX_BODY = 64 * 1024

export function createHubHandler(o: HttpOptions) {
  const hub = o.hub
  const COOKIE = o.cookieName ?? 'hub_session'
  /** 這個請求用哪個語言（錯誤訊息照這個換） */
  const locs = new WeakMap<ServerResponse, Locale>()
  const localeOf = (req: IncomingMessage): Locale => o.locale ?? localeFromAcceptLanguage(req.headers['accept-language']) ?? 'zh-TW'

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const isStr = typeof body === 'string'
    const err = !isStr && body && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : null
    if (err !== null) body = { ...(body as object), error: hubErrorText(err, locs.get(res) ?? 'zh-TW') }
    res.writeHead(status, {
      'Content-Type': isStr ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      ...(isStr ? { 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'" } : {}),
      ...headers,
    })
    res.end(isStr ? body : JSON.stringify(body))
  }
  const cookieOf = (req: IncomingMessage) => {
    const m = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))
    return m ? decodeURIComponent(m.slice(COOKIE.length + 1)) : null
  }
  const bearerOf = (req: IncomingMessage) => {
    const h = String(req.headers.authorization ?? '')
    return h.startsWith('Bearer ') ? h.slice(7).trim() : null
  }
  const ipOf = (req: IncomingMessage) => {
    const h = (k: string) => { const v = req.headers[k]; return (Array.isArray(v) ? v[0] : v)?.split(',')[0].trim() || null }
    if (o.clientKey && sameSecret(h('x-hub-client'), o.clientKey) && h('x-hub-client-ip')) return h('x-hub-client-ip')
    if (o.trustProxy === 'cloudflare' && h('cf-connecting-ip')) return h('cf-connecting-ip')
    return req.socket.remoteAddress ?? 'unknown'
  }
  const readBody = (req: IncomingMessage) => new Promise<Record<string, unknown>>((resolve, reject) => {
    let n = 0; const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => { n += c.length; if (n > MAX_BODY) { reject(new HubError('invalid', '內容太大')); req.destroy() } else chunks.push(c) })
    req.on('end', () => { if (!chunks.length) return resolve({}); try { const j = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(j && typeof j === 'object' ? j : {}) } catch { reject(new HubError('invalid', '要 JSON')) } })
    req.on('error', reject)
  })
  const status = (e: HubError) => ({ conflict: 409, not_found: 404, invalid: 400, forbidden: 403, unauthorized: 401, locked: 429 })[e.code]

  /** 用 cookie 的寫入：一定要 JSON、有 Origin 要同源（擋跨站） */
  const csrfOk = (req: IncomingMessage, viaCookie: boolean) => {
    if (!viaCookie || req.method === 'GET') return true
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return false
    const origin = req.headers.origin
    if (origin) { try { return new URL(origin).host === req.headers.host } catch { return false } }
    return true
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://hub.local')
    const path = url.pathname
    const method = req.method ?? 'GET'
    const ip = ipOf(req)
    const lc = localeOf(req)
    locs.set(res, lc)
    try {
      if (method === 'GET' && path === '/healthz') return send(res, 200, { ok: true })
      if (method === 'GET' && path === '/') return send(res, 200, adminPage(lc))
      if (method === 'GET' && path === '/setup') return send(res, 200, setupPage(lc))

      if (path === '/api/projects/register' && method === 'POST') {
        // 只給工作主機本機（經 Tunnel 進來的帶 cf-connecting-ip，一律擋）
        if (req.headers['cf-connecting-ip'] && !o.allowRemoteRegister) return send(res, 404, { error: '找不到' })
        if (!sameSecret(bearerOf(req), o.serviceKey)) return send(res, 401, { error: '服務金鑰不對' })
        return send(res, 200, await hub.registerProject(await readBody(req), ip))
      }
      if (path === '/api/login' && method === 'POST') {
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: '要 JSON' })
        const b = await readBody(req)
        const r = await hub.login(String(b.username ?? ''), String(b.password ?? ''), ip)
        if (b.mode === 'token') return send(res, 200, { token: r.token, expires_at: r.expiresAt, viewer: r.viewer })
        const maxAge = Math.max(60, Math.floor((Date.parse(r.expiresAt) - Date.now()) / 1000))
        return send(res, 200, { ok: true, viewer: r.viewer }, { 'Set-Cookie': `${COOKIE}=${encodeURIComponent(r.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${o.secureCookie ? '; Secure' : ''}` })
      }
      if (path === '/api/setup' && method === 'POST') {
        const b = await readBody(req)
        return send(res, 200, await hub.completeSetup(String(b.token ?? ''), String(b.password ?? ''), ip))
      }

      // 以下要登入
      const bearer = bearerOf(req)
      const token = bearer ?? cookieOf(req)
      const viaCookie = !bearer
      if (path === '/api/logout' && method === 'POST') {
        if (token && csrfOk(req, viaCookie)) await hub.logout(token, ip)
        return send(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` })
      }
      if (!path.startsWith('/api/')) return send(res, 404, { error: '找不到' })
      const v = await hub.viewerFor(token)
      if (!v) return send(res, 401, { error: '請重新登入' })
      if (!csrfOk(req, viaCookie)) return send(res, 403, { error: '請從樓層管理畫面操作' })

      if (method === 'GET' && path === '/api/me') return send(res, 200, { viewer: v })
      if (method === 'GET' && path === '/api/floors') return send(res, 200, { viewer: { username: v.username, nickname: v.nickname, is_super: v.isSuper }, floors: await hub.floorsFor(v), issued_at: new Date().toISOString(), token_ttl_sec: hub.tokenTtlSec })
      return await admin(req, res, v, method, path, url)
    } catch (e) {
      if (e instanceof HubError) return send(res, status(e), { error: e.message })
      console.error('[office-hub]', (e as Error).message)
      return send(res, 500, { error: '伺服器錯誤' })
    }
  }

  async function admin(req: IncomingMessage, res: ServerResponse, v: Viewer, method: string, path: string, url: URL) {
    let m: RegExpMatchArray | null
    if (method === 'GET' && path === '/api/admin/state') return send(res, 200, await hub.adminState(v))
    if (method === 'GET' && path === '/api/admin/audit') return send(res, 200, { rows: await hub.listAudit(v, Number(url.searchParams.get('limit') ?? 200)) })
    if (method === 'POST' && path === '/api/admin/floors') return send(res, 200, { floor: await hub.createFloor(v, await readBody(req)) })
    if (method === 'PATCH' && (m = path.match(/^\/api\/admin\/floors\/([a-z0-9_-]+)$/))) { await hub.updateFloor(v, m[1], await readBody(req)); return send(res, 200, { ok: true }) }
    if (method === 'POST' && path === '/api/admin/accounts') {
      const r = await hub.createAccount(v, await readBody(req))
      return send(res, 200, { account: { id: r.account.id, username: r.account.username }, setup: { url: r.setup.url, token: r.setup.token, expires_at: r.setup.expiresAt } })
    }
    if (method === 'PATCH' && (m = path.match(/^\/api\/admin\/accounts\/(\d+)$/))) { await hub.updateAccount(v, Number(m[1]), await readBody(req)); return send(res, 200, { ok: true }) }
    if (method === 'POST' && (m = path.match(/^\/api\/admin\/accounts\/(\d+)\/setup-link$/))) {
      if (!v.isSuper) throw new HubError('forbidden', '只有超管能改樓層與帳號')
      const s = await hub.createSetupLink(Number(m[1]), v.username)
      return send(res, 200, { setup: { url: s.url, token: s.token, expires_at: s.expiresAt } })
    }
    if (method === 'PATCH' && path === '/api/admin/access') {
      const b = await readBody(req)
      await hub.setAccess(v, Number(b.account_id), String(b.floor_key ?? ''), b.allow === true)
      return send(res, 200, { ok: true })
    }
    if (method === 'PATCH' && path === '/api/admin/deciders') {
      const b = await readBody(req)
      await hub.setDecider(v, Number(b.account_id), String(b.floor_key ?? ''), b.on === true)
      return send(res, 200, { ok: true })
    }
    return send(res, 404, { error: '找不到' })
  }

  return handle
}

export function startHubServer(o: HttpOptions & { port: number; host?: string }): Promise<Server> {
  const handler = createHubHandler(o)
  const server = createServer((req, res) => { void handler(req, res) })
  return new Promise((resolve) => server.listen(o.port, o.host ?? '127.0.0.1', () => resolve(server)))
}
