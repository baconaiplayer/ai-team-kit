/**
 * office-hub 的業務邏輯：登入（限流）、session、一次性設定密碼、樓層、帳號、樓層權限、決定人、專案登記、稽核。
 * HTTP 在 http.ts；這裡不碰 req／res，測試直接打。
 *
 * 權限：超管（is_super）一律可進所有啟用中的樓層、可以改設定；其他帳號只看得到、進得去 floor_access 有的那幾層，
 * 也只看得到那幾層的決定人。帳號名單只有超管看得到（各專案的人互相看不到）。
 */
import {
  DEFAULT_STYLES, DUMMY_HASH, LOCK_MS, LOGIN_FAILED_MESSAGE, LOGIN_LOCKED_MESSAGE, USERNAME_RE,
  decryptSecret, encryptSecret, floorProblem, hashPassword, ipHash, isLocked, nextFloorNo, nextStyle, normalizeUsername,
  passwordProblem, randomToken, recordFailure, sha256, signFloorToken, verifyPassword, FLOOR_TOKEN_TTL_SEC, KEY_RE,
} from './rules'
import { HubError, type Account, type Floor, type HubStore, type Project } from './store/types'
import { getLocale, tr } from '../core/i18n'
import { HUB_DEV } from './messages'

export interface HubOptions {
  store: HubStore
  /** hub 主金鑰：加密專案金鑰、IP 雜湊（≥32 字，放工作主機的金鑰檔） */
  secret: string
  clock?: () => Date
  sessionHours?: number
  setupLinkHours?: number
  /** 一次性連結的網址前綴（例 https://<hub 網域>） */
  publicUrl?: string
  styles?: readonly string[]
}

export interface Viewer { id: number; username: string; nickname: string | null; isSuper: boolean }
export interface ViewerFloor {
  key: string; name: string; floor_no: number; style: string; project_key: string | null; can_enter: true
  /** 那一層辦公室資料的端點（專案登記時給的）；null＝還沒接 */
  endpoint: string | null
  deciders: { username: string; nickname: string | null }[]
  is_decider: boolean
  /** 給那個專案的資料端點驗身分（10 分鐘）；專案還沒有金鑰時沒有 */
  floor_token: string | null
}

const MIN_SECRET = 32

export function createHub(o: HubOptions) {
  if (!o.secret || o.secret.length < MIN_SECRET) throw new Error(tr(HUB_DEV, getLocale())('secretShort', { n: MIN_SECRET }))
  const store = o.store
  const now = () => (o.clock ?? (() => new Date()))()
  const sessionMs = (o.sessionHours ?? 12) * 3600_000
  const setupMs = (o.setupLinkHours ?? 72) * 3600_000
  const styles = o.styles ?? DEFAULT_STYLES
  const ih = (ip: string | null | undefined) => (ip ? ipHash(ip, o.secret) : null)
  const audit = (actor: string, action: string, target: string | null, detail: Record<string, unknown> = {}, ip?: string | null) =>
    store.audit({ actor, action, target, detail, ip_hash: ih(ip) })

  // ───── 登入 ─────
  async function login(usernameIn: string, password: string, ip: string | null): Promise<{ token: string; expiresAt: string; viewer: Viewer }> {
    const t = now().getTime()
    const username = normalizeUsername(usernameIn)
    const ipKey = `ip:${ih(ip || 'unknown')}`
    const acctKey = `acct:${username}`
    // IP 先看、帳號後看；鎖定中就算密碼對也擋
    const [ipRow, acctRow] = await Promise.all([store.getThrottle(ipKey), username ? store.getThrottle(acctKey) : null])
    if (isLocked(ipRow, t) || isLocked(acctRow, t)) throw new HubError('locked', LOGIN_LOCKED_MESSAGE)
    const acct = username ? await store.getAccountByUsername(username) : null
    const ok = acct ? verifyPassword(password, acct.password_hash) : (verifyPassword(password, DUMMY_HASH), false)
    if (!ok || !acct || acct.status !== 'active') {
      const rows: [string, typeof ipRow][] = [[ipKey, ipRow], ...(username ? [[acctKey, acctRow] as [string, typeof ipRow]] : [])]
      for (const [key, row] of rows) {
        const r = recordFailure(row, key, t)
        await store.putThrottle(r.row)
        if (r.lockedNow) await audit('system', '登入鎖定', key.startsWith('ip:') ? 'ip' : username, { minutes: LOCK_MS / 60_000 }, ip)
      }
      await audit(username || '(空白)', '登入失敗', username || null, {}, ip)
      throw new HubError('unauthorized', LOGIN_FAILED_MESSAGE)
    }
    await store.deleteThrottle(acctKey)
    const token = randomToken()
    const expiresAt = new Date(t + sessionMs).toISOString()
    await store.insertSession({ token_hash: sha256(token), account_id: acct.id, expires_at: expiresAt, revoked_at: null, ip_hash: ih(ip) })
    await store.updateAccount(acct.id, { last_login_at: new Date(t).toISOString() })
    await audit(acct.username, '登入', acct.username, {}, ip)
    return { token, expiresAt, viewer: toViewer(acct) }
  }
  const toViewer = (a: Account): Viewer => ({ id: a.id, username: a.username, nickname: a.nickname, isSuper: a.is_super })

  async function viewerFor(token: string | null | undefined): Promise<Viewer | null> {
    if (!token) return null
    const s = await store.getSession(sha256(token))
    if (!s || s.revoked_at || Date.parse(s.expires_at) <= now().getTime()) return null
    const a = await store.getAccount(s.account_id)
    return a && a.status === 'active' ? toViewer(a) : null
  }
  async function logout(token: string, ip?: string | null) {
    const v = await viewerFor(token)
    await store.revokeSession(sha256(token), now().toISOString())
    if (v) await audit(v.username, '登出', v.username, {}, ip)
  }

  // ───── 一次性設定密碼 ─────
  async function createSetupLink(accountId: number, by: string): Promise<{ token: string; url: string | null; expiresAt: string }> {
    const a = await store.getAccount(accountId)
    if (!a) throw new HubError('not_found', '找不到這個帳號')
    const t = now()
    await store.revokeSetupTokens(accountId, t.toISOString())
    const token = randomToken()
    const expiresAt = new Date(t.getTime() + setupMs).toISOString()
    await store.insertSetupToken({ token_hash: sha256(token), account_id: accountId, expires_at: expiresAt, used_at: null, created_by: by })
    await audit(by, '產生設定密碼連結', a.username, { hours: setupMs / 3600_000 })
    return { token, url: o.publicUrl ? `${o.publicUrl.replace(/\/$/, '')}/setup?t=${token}` : null, expiresAt }
  }
  async function completeSetup(token: string, password: string, ip?: string | null) {
    const p = passwordProblem(password)
    if (p) throw new HubError('invalid', p)
    const t = now().toISOString()
    const row = await store.consumeSetupToken(sha256(String(token || '')), t)
    if (!row) throw new HubError('invalid', '連結無效或已經用過，請找管理員重新產生')
    const a = await store.getAccount(row.account_id)
    if (!a || a.status !== 'active') throw new HubError('invalid', '這個帳號已停用')
    await store.updateAccount(a.id, { password_hash: hashPassword(password) })
    await store.revokeAccountSessions(a.id, t)
    await store.deleteThrottle(`acct:${a.username}`)
    await audit(a.username, '設定密碼', a.username, {}, ip)
    return { username: a.username }
  }

  // ───── 看得到哪幾層 ─────
  async function floorsFor(v: Viewer): Promise<ViewerFloor[]> {
    const [floors, access, deciders, accounts, projects] = await Promise.all([store.listFloors(), store.listAccess(), store.listDeciders(), store.listAccounts(), store.listProjects()])
    const mine = new Set(access.filter((p) => p.account_id === v.id).map((p) => p.floor_key))
    const byId = new Map(accounts.map((a) => [a.id, a]))
    const proj = new Map(projects.map((p) => [p.key, p]))
    const t = now().getTime()
    return floors
      .filter((f) => f.active && (v.isSuper || mine.has(f.key)))
      .sort((a, b) => b.floor_no - a.floor_no)
      .map((f) => {
        const ds = deciders.filter((d) => d.floor_key === f.key).map((d) => byId.get(d.account_id)).filter((a): a is Account => !!a && a.status === 'active')
        const p = f.project_key ? proj.get(f.project_key) : undefined
        const isDecider = ds.some((d) => d.id === v.id)
        let floorToken: string | null = null
        if (p?.floor_secret_enc && p.active) {
          floorToken = signFloorToken({ sub: v.username, name: v.nickname, floor: f.key, project: p.key, decider: isDecider, super: v.isSuper }, decryptSecret(p.floor_secret_enc, o.secret), t)
        }
        return {
          key: f.key, name: f.name, floor_no: f.floor_no, style: f.style, project_key: f.project_key, can_enter: true as const,
          endpoint: p?.active ? p.endpoint : null,
          deciders: ds.map((d) => ({ username: d.username, nickname: d.nickname })),
          is_decider: isDecider, floor_token: floorToken,
        }
      })
  }

  // ───── 超管管理 ─────
  const needSuper = (v: Viewer) => { if (!v.isSuper) throw new HubError('forbidden', '只有超管能改樓層與帳號') }

  async function adminState(v: Viewer) {
    needSuper(v)
    const [floors, accounts, access, deciders, projects] = await Promise.all([store.listFloors(), store.listAccounts(), store.listAccess(), store.listDeciders(), store.listProjects()])
    return {
      floors,
      projects: projects.map(({ floor_secret_enc, ...p }) => ({ ...p, has_secret: !!floor_secret_enc })),
      accounts: accounts.map((a) => ({
        id: a.id, username: a.username, nickname: a.nickname, is_super: a.is_super, status: a.status, source: a.source,
        password_set: !!a.password_hash, last_login_at: a.last_login_at,
        floors: access.filter((p) => p.account_id === a.id).map((p) => p.floor_key),
        decides: deciders.filter((p) => p.account_id === a.id).map((p) => p.floor_key),
      })),
      styles: [...new Set([...styles, ...floors.map((f) => f.style)])],
    }
  }

  async function createFloor(v: Viewer, b: Record<string, unknown>) {
    needSuper(v)
    const pr = floorProblem(b)
    if (pr) throw new HubError('invalid', pr)
    const f: Floor = {
      key: String(b.key), name: String(b.name).trim(), floor_no: Number(b.floor_no), style: typeof b.style === 'string' && b.style ? b.style : 'loft',
      project_key: typeof b.project_key === 'string' && b.project_key ? b.project_key : null, active: true, protected: b.protected === true,
    }
    if (f.project_key && !(await store.getProject(f.project_key))) throw new HubError('invalid', '找不到這個專案（要先登記專案）')
    await store.insertFloor(f)
    await audit(v.username, '新增樓層', f.key, { name: f.name, floor_no: f.floor_no, style: f.style, project_key: f.project_key })
    return f
  }

  async function updateFloor(v: Viewer, key: string, b: Record<string, unknown>) {
    needSuper(v)
    const f = await store.getFloor(key)
    if (!f) throw new HubError('not_found', '找不到這個樓層')
    const patch: Partial<Floor> = {}
    const pr = floorProblem({ name: b.name, floor_no: b.floor_no, style: b.style, project_key: b.project_key }, true)
    if (pr) throw new HubError('invalid', pr)
    if (typeof b.name === 'string') patch.name = b.name.trim()
    if (b.floor_no !== undefined) patch.floor_no = Number(b.floor_no)
    if (typeof b.style === 'string') patch.style = b.style
    if ('project_key' in b) {
      patch.project_key = typeof b.project_key === 'string' && b.project_key ? b.project_key : null
      if (patch.project_key && !(await store.getProject(patch.project_key))) throw new HubError('invalid', '找不到這個專案')
    }
    if (typeof b.active === 'boolean') {
      if (f.protected && !b.active) throw new HubError('invalid', '這一層設成不能停用')
      patch.active = b.active
    }
    if (!Object.keys(patch).length) throw new HubError('invalid', '沒有要改的欄位')
    await store.updateFloor(key, patch)
    await audit(v.username, '修改樓層', key, patch as Record<string, unknown>)
  }

  async function createAccount(v: Viewer, b: Record<string, unknown>): Promise<{ account: Account; setup: Awaited<ReturnType<typeof createSetupLink>> }> {
    needSuper(v)
    const username = normalizeUsername(b.username)
    if (!USERNAME_RE.test(username)) throw new HubError('invalid', '帳號 2～40 字，小寫英數與 . _ -')
    const nickname = typeof b.nickname === 'string' && b.nickname.trim() ? b.nickname.trim().slice(0, 30) : null
    const account = await store.insertAccount({ username, nickname, password_hash: null, is_super: b.is_super === true, status: 'active', source: 'manual' })
    await audit(v.username, '新增帳號', username, { is_super: account.is_super })
    return { account, setup: await createSetupLink(account.id, v.username) }
  }

  async function activeSupers() { return (await store.listAccounts()).filter((a) => a.is_super && a.status === 'active') }

  async function updateAccount(v: Viewer, id: number, b: Record<string, unknown>) {
    needSuper(v)
    const a = await store.getAccount(id)
    if (!a) throw new HubError('not_found', '找不到這個帳號')
    const patch: Partial<Account> = {}
    if (typeof b.nickname === 'string') patch.nickname = b.nickname.trim().slice(0, 30) || null
    if (typeof b.is_super === 'boolean') patch.is_super = b.is_super
    if (b.status === 'active' || b.status === 'disabled') patch.status = b.status
    if (!Object.keys(patch).length) throw new HubError('invalid', '沒有要改的欄位')
    const losingSuper = a.is_super && a.status === 'active' && (patch.is_super === false || patch.status === 'disabled')
    if (losingSuper && id === v.id) throw new HubError('invalid', '不能拿掉自己的超管或停用自己')
    if (losingSuper && (await activeSupers()).length <= 1) throw new HubError('invalid', '至少要留一位超管')
    await store.updateAccount(id, patch)
    if (patch.status === 'disabled') await store.revokeAccountSessions(id, now().toISOString())
    await audit(v.username, '修改帳號', a.username, patch as Record<string, unknown>)
  }

  async function setAccess(v: Viewer, accountId: number, floorKey: string, allow: boolean) {
    needSuper(v)
    const [a, f] = await Promise.all([store.getAccount(accountId), store.getFloor(floorKey)])
    if (!a) throw new HubError('not_found', '找不到這個帳號')
    if (!f) throw new HubError('not_found', '找不到這個樓層')
    await store.setAccess(accountId, floorKey, allow)
    if (!allow && !a.is_super) await store.setDecider(accountId, floorKey, false) // 進不去那層就不能當那層的決定人
    await audit(v.username, allow ? '開放樓層' : '收回樓層', `${a.username}:${floorKey}`)
  }

  async function setDecider(v: Viewer, accountId: number, floorKey: string, on: boolean) {
    needSuper(v)
    const [a, f, access] = await Promise.all([store.getAccount(accountId), store.getFloor(floorKey), store.listAccess()])
    if (!a) throw new HubError('not_found', '找不到這個帳號')
    if (!f) throw new HubError('not_found', '找不到這個樓層')
    if (on && !a.is_super && !access.some((p) => p.account_id === accountId && p.floor_key === floorKey)) throw new HubError('invalid', '要先開放這一層給他，才能當決定人')
    await store.setDecider(accountId, floorKey, on)
    await audit(v.username, on ? '設為決定人' : '取消決定人', `${a.username}:${floorKey}`)
  }

  // ───── 專案登記（init 用服務金鑰打）─────
  async function registerProject(b: Record<string, unknown>, ip?: string | null): Promise<{ created: boolean; project: Omit<Project, 'floor_secret_enc'>; floor: Floor; floor_secret: string | null; deciders: { added: string[]; unknown: string[] } }> {
    const key = typeof b.key === 'string' ? b.key.trim() : ''
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    if (!KEY_RE.test(key)) throw new HubError('invalid', '專案代號只能小寫英數與 - _')
    if (!name || name.length > 30) throw new HubError('invalid', '名稱 1～30 字')
    const endpoint = typeof b.endpoint === 'string' && b.endpoint ? b.endpoint : null
    if (endpoint && !/^https?:\/\//.test(endpoint)) throw new HubError('invalid', '端點要 http(s):// 開頭')
    const rotate = b.rotate_secret === true
    let project = await store.getProject(key)
    let created = false
    let floorSecret: string | null = null
    if (!project) {
      floorSecret = randomToken()
      project = await store.insertProject({ key, name, endpoint, floor_secret_enc: encryptSecret(floorSecret, o.secret), source: 'register', active: true })
      created = true
    } else {
      const patch: Partial<Project> = {}
      if (endpoint && endpoint !== project.endpoint) patch.endpoint = endpoint
      if (rotate || !project.floor_secret_enc) { floorSecret = randomToken(); patch.floor_secret_enc = encryptSecret(floorSecret, o.secret) }
      if (Object.keys(patch).length) await store.updateProject(key, patch)
    }
    const floors = await store.listFloors()
    let floor = floors.find((f) => f.project_key === key) ?? null
    if (!floor) {
      const takeover = typeof b.takeover === 'string' ? floors.find((f) => f.key === b.takeover && !f.project_key) : undefined
      if (takeover) {
        await store.updateFloor(takeover.key, { project_key: key, name, active: true })
        floor = { ...takeover, project_key: key, name, active: true }
      } else {
        const no = typeof b.floor_no === 'number' ? b.floor_no : nextFloorNo(floors.filter((f) => f.active).map((f) => f.floor_no))
        if (!no) throw new HubError('conflict', '大樓沒有空的樓層了')
        const style = typeof b.style === 'string' && b.style ? b.style : nextStyle(floors.map((f) => f.style), styles)
        const fk = floors.some((f) => f.key === key) ? `${key}-${no}` : key
        floor = { key: fk, name, floor_no: no, style, project_key: key, active: true, protected: false }
        const pr = floorProblem(floor)
        if (pr) throw new HubError('invalid', pr)
        await store.insertFloor(floor)
      }
    }
    // 決定人：給的帳號名單裡 hub 已經有的才加（順便開放那一層）
    const added: string[] = [], unknown: string[] = []
    for (const u of Array.isArray(b.deciders) ? b.deciders : []) {
      const a = await store.getAccountByUsername(normalizeUsername(u))
      if (!a) { unknown.push(String(u)); continue }
      await store.setAccess(a.id, floor.key, true)
      await store.setDecider(a.id, floor.key, true)
      added.push(a.username)
    }
    await audit('service:register', created ? '登記專案' : '更新專案登記', key, { floor: floor.key, floor_no: floor.floor_no, deciders: added, rotated: !!floorSecret && !created }, ip)
    const { floor_secret_enc: _e, ...pub } = (await store.getProject(key))!
    return { created, project: pub, floor, floor_secret: floorSecret, deciders: { added, unknown } }
  }

  /** 直接建專案（匯入用），回那個專案的樓層金鑰明碼（只回這一次） */
  async function addProject(p: { key: string; name: string; endpoint: string | null; source: Project['source'] }): Promise<string> {
    if (!KEY_RE.test(p.key)) throw new HubError('invalid', '專案代號只能小寫英數與 - _')
    const secret = randomToken()
    await store.insertProject({ key: p.key, name: p.name.slice(0, 30), endpoint: p.endpoint, floor_secret_enc: encryptSecret(secret, o.secret), source: p.source, active: true })
    return secret
  }

  return {
    store, login, addProject, logout, viewerFor, createSetupLink, completeSetup, floorsFor,
    adminState, createFloor, updateFloor, createAccount, updateAccount, setAccess, setDecider, registerProject,
    listAudit: async (v: Viewer, limit = 200) => { needSuper(v); return store.listAudit(Math.min(Math.max(limit, 1), 500)) },
    tokenTtlSec: FLOOR_TOKEN_TTL_SEC,
  }
}
export type Hub = ReturnType<typeof createHub>
