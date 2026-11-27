/**
 * office-hub HTTP：cookie 登入、Bearer、擋跨站寫入、超管限定、專案登記（服務金鑰、只收本機）、
 * 只相信帶對用戶端金鑰的使用者 IP；init 用的 bin/hub-register.mjs（沒開記待辦、--flush 補登記）。
 */
import { spawnSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHub, MemoryHubStore, startHubServer, hubRules, createHubClient, verifyFloorToken } from '../packages/hub'

const SERVICE = 'service-key-'.padEnd(32, 's')
const CLIENT = 'client-key-'.padEnd(32, 'c')
let server: Server
let base = ''
const store = new MemoryHubStore()
const hub = createHub({ store, secret: 'http-secret-'.padEnd(40, 'h') })

beforeAll(async () => {
  await store.insertAccount({ username: 'root', nickname: '老大', password_hash: hubRules.hashPassword('root-password-1'), is_super: true, status: 'active', source: 'manual' })
  await store.insertAccount({ username: 'staff', nickname: null, password_hash: hubRules.hashPassword('staff-password-1'), is_super: false, status: 'active', source: 'manual' })
  server = await startHubServer({ hub, serviceKey: SERVICE, clientKey: CLIENT, trustProxy: 'cloudflare', port: 0 })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))

type J = any
const json = async (r: Response): Promise<J> => r.json()
const j = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })

describe('office-hub HTTP', () => {
  it('畫面與 healthz；沒登入 401', async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    const page = await fetch(`${base}/`)
    expect(page.headers.get('content-type')).toMatch(/text\/html/)
    expect(await page.text()).toContain('辦公室樓層管理')
    expect((await fetch(`${base}/api/floors`)).status).toBe(401)
  })

  it('cookie 登入（HttpOnly、SameSite=Lax）→ 能用；用 cookie 的寫入不是 JSON 或跨站 Origin 一律擋', async () => {
    const r = await j('POST', '/api/login', { username: 'root', password: 'root-password-1' })
    expect(r.status).toBe(200)
    const sc = r.headers.get('set-cookie')!
    expect(sc).toMatch(/hub_session=.+; Path=\/; HttpOnly; SameSite=Lax/)
    const cookie = sc.split(';')[0]
    expect((await fetch(`${base}/api/admin/state`, { headers: { Cookie: cookie } })).status).toBe(200)
    const form = await fetch(`${base}/api/admin/floors`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'key=x' })
    expect(form.status).toBe(403)
    const cross = await j('POST', '/api/admin/floors', { key: 'evil', name: 'x', floor_no: 3 }, { Cookie: cookie, Origin: 'https://evil.example' })
    expect(cross.status).toBe(403)
    const ok = await j('POST', '/api/admin/floors', { key: 'lobby', name: '大廳', floor_no: 1 }, { Cookie: cookie, Origin: base })
    expect(ok.status).toBe(200)
  })

  it('一般帳號：Bearer 拿自己的樓層；管理 API 403；錯密碼 401 一樣的話', async () => {
    const bad = await j('POST', '/api/login', { username: 'staff', password: 'nope', mode: 'token' })
    expect(bad.status).toBe(401)
    expect((await json(bad)).error).toBe('帳號或密碼錯誤')
    const r = await json(await j('POST', '/api/login', { username: 'staff', password: 'staff-password-1', mode: 'token' }))
    const auth = { Authorization: `Bearer ${r.token}` }
    const fl = await json(await fetch(`${base}/api/floors`, { headers: auth }))
    expect(fl.floors).toEqual([])
    expect((await fetch(`${base}/api/admin/state`, { headers: auth })).status).toBe(403)
  })

  it('專案登記：要服務金鑰、經 Tunnel 進來（cf-connecting-ip）一律擋；回樓層與那專案的金鑰', async () => {
    expect((await j('POST', '/api/projects/register', { key: 'demo', name: 'Demo' })).status).toBe(401)
    expect((await j('POST', '/api/projects/register', { key: 'demo', name: 'Demo' }, { Authorization: `Bearer ${SERVICE}`, 'cf-connecting-ip': '1.2.3.4' })).status).toBe(404)
    const r = await j('POST', '/api/projects/register', { key: 'demo', name: 'Demo' }, { Authorization: `Bearer ${SERVICE}` })
    expect(r.status).toBe(200)
    const b = await json(r)
    expect(b.floor).toMatchObject({ key: 'demo', floor_no: 100 })
    // 超管看得到，通行證用那專案的金鑰驗得過
    const login = await json(await j('POST', '/api/login', { username: 'root', password: 'root-password-1', mode: 'token' }))
    const fl = await json(await fetch(`${base}/api/floors`, { headers: { Authorization: `Bearer ${login.token}` } }))
    const demo = fl.floors.find((f: { key: string }) => f.key === 'demo')
    expect(verifyFloorToken(demo.floor_token, b.floor_secret, { project: 'demo' })).toMatchObject({ sub: 'root', super: true })
  })

  it('限流照真正使用者的 IP：只有帶對用戶端金鑰才相信 X-Hub-Client-Ip', async () => {
    const client = createHubClient({ baseUrl: base, clientKey: CLIENT })
    for (let i = 0; i < 11; i++) await client.login(`ghost${i}`, 'x', '50.50.50.50')
    const blocked = await client.login('root', 'root-password-1', '50.50.50.50')
    expect(blocked).toMatchObject({ ok: false, status: 429 })
    const other = await client.login('root', 'root-password-1', '60.60.60.60')
    expect(other.ok).toBe(true)
    // 沒帶金鑰時 X-Hub-Client-Ip 不算數（照 cf-connecting-ip／連線位址）
    const noKey = await j('POST', '/api/login', { username: 'root', password: 'root-password-1', mode: 'token' }, { 'X-Hub-Client-Ip': '50.50.50.50', 'cf-connecting-ip': '70.70.70.70' })
    expect(noKey.status).toBe(200)
    if (other.ok) expect((await client.floors(other.token)).ok).toBe(true)
  })
})

describe('bin/hub-register.mjs（init 呼叫）', () => {
  const REG = resolve('bin/hub-register.mjs')
  it('hub 沒開：記待辦、不失敗；--flush 等 hub 開了再登記，樓層金鑰寫進專案金鑰檔', async () => {
    const state = mkdtempSync(join(tmpdir(), 'kit-hubreg-'))
    const envFile = join(state, 'proj.env')
    writeFileSync(envFile, 'A=1\n')
    const off = spawnSync(process.execPath, [REG, 'later', '晚一點', '--deciders', 'root', '--secret-file', envFile], { env: { ...process.env, KIT_STATE_DIR: state, HUB_URL: 'http://127.0.0.1:9', HUB_SERVICE_KEY: SERVICE } })
    expect(off.status).toBe(0)
    expect(off.stdout.toString()).toMatch(/記成待辦/)
    const pending = JSON.parse(readFileSync(join(state, 'hub-pending', 'later.json'), 'utf8'))
    expect(pending).toMatchObject({ key: 'later', deciders: ['root'] })
    expect(JSON.stringify(pending)).not.toContain(SERVICE)
    // hub 開著：flush（子程序要非同步跑，不然會卡住這邊的伺服器）
    writeFileSync(join(state, 'hub.env'), `HUB_URL=${base}\nHUB_SERVICE_KEY=${SERVICE}\n`)
    const out = await new Promise<string>((res) => {
      const p = spawn(process.execPath, [REG, '--flush'], { env: { ...process.env, KIT_STATE_DIR: state, HUB_URL: '', HUB_SERVICE_KEY: '' } })
      let s = ''; p.stdout.on('data', (d) => { s += d }); p.on('close', () => res(s))
    })
    expect(out).toMatch(/登記好了/)
    expect(existsSync(join(state, 'hub-pending', 'later.json'))).toBe(false)
    expect(readFileSync(envFile, 'utf8')).toMatch(/^A=1\nHUB_FLOOR_SECRET=[A-Za-z0-9_-]{40,}\n$/)
    const root = (await store.getAccountByUsername('root'))!
    expect((await store.listDeciders()).some((d) => d.account_id === root.id && d.floor_key === 'later')).toBe(true)
  })
})

describe('office-hub setup（Node 版，各平台）', () => {
  it('乾跑只列檔；--apply 產設定檔（亂數金鑰、權限 600）、常駐服務、Tunnel；已經有的設定檔不動', async () => {
    const { hubSetup } = await import('../packages/hub/setup')
    const { mkdtempSync, readFileSync, statSync, existsSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const state = mkdtempSync(join(tmpdir(), 'kit-hubsetup-'))
    const dry = hubSetup({ stateDir: state, platform: 'linux', hostname: 'hub.example.test' })
    expect(dry.files.length).toBeGreaterThan(0)
    expect(existsSync(join(state, 'hub.env'))).toBe(false)
    for (const platform of ['macos', 'linux', 'windows'] as const) hubSetup({ stateDir: state, platform, hostname: 'hub.example.test', apply: true })
    const env = readFileSync(join(state, 'hub.env'), 'utf8')
    expect(env).toMatch(/^HUB_SECRET=[A-Za-z0-9_-]{48}$/m)
    expect(env).toMatch(/^HUB_PUBLIC_URL=https:\/\/hub\.example\.test$/m)
    if (process.platform !== 'win32') expect(statSync(join(state, 'hub.env')).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(state, 'office-hub/linux/aiteam-office-hub.service'), 'utf8')).toMatch(/Restart=always/)
    expect(readFileSync(join(state, 'office-hub/macos/local.aiteam.office-hub.plist'), 'utf8')).toMatch(/<key>HUB_ENV_FILE<\/key>/)
    expect(readFileSync(join(state, 'office-hub/windows/aiteam-office-hub.cmd'), 'utf8')).toMatch(/serve/)
    expect(readFileSync(join(state, 'office-hub/cloudflared.yml'), 'utf8')).toMatch(/hostname: hub\.example\.test/)
    for (const f of ['office-hub/linux/aiteam-office-hub.service', 'office-hub/macos/local.aiteam.office-hub.plist']) expect(readFileSync(join(state, f), 'utf8')).not.toMatch(/HUB_SECRET=/)
    const again = hubSetup({ stateDir: state, platform: 'linux', apply: true })
    expect(again.notes.join()).toMatch(/已經有，不動/)
    expect(readFileSync(join(state, 'hub.env'), 'utf8')).toBe(env)
    expect(() => hubSetup({ stateDir: state, hostname: 'bad host; rm' })).toThrow(/hostname/)
  })
})
