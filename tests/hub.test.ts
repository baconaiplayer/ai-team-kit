/**
 * office-hub：登入與限流、一次性連結、樓層與權限（各專案互相看不到）、決定人、樓層通行證、專案登記、匯入、斷線退回。
 * 記憶體版一定跑；KIT_TEST_PG_URL 有設再跑 Postgres 版（臨時 schema kit_hubtest_<隨機>，跑完 DROP）。
 */
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createHub, MemoryHubStore, PgHubStore, applyHubMigrations, verifyFloorToken, signFloorToken, buildImportFile, applyImport, resolveFloors, homeFloorDefault, CACHE_MAX_AGE_MS, nextFloorNo, nextStyle, hubRules, type HubStore, type Hub, type HubFloor } from '../packages/hub'

const SECRET = 'test-secret-'.padEnd(40, 'x')
const PG_URL = process.env.KIT_TEST_PG_URL ?? ''

function suite(kind: 'memory' | 'pg') {
  const d = kind === 'pg' && !PG_URL ? describe.skip : describe
  d(`office-hub service（${kind}）`, () => {
    let store: HubStore
    let hub: Hub
    let t = Date.parse('2026-11-28T02:00:00Z')
    let client: pg.Client | null = null
    const schema = `kit_hubtest_${randomBytes(4).toString('hex')}`
    beforeAll(async () => {
      if (kind === 'pg') {
        client = new pg.Client({ connectionString: PG_URL })
        await client.connect()
        await applyHubMigrations(client, schema)
        expect(await applyHubMigrations(client, schema)).toEqual([]) // 再跑一次不重跑
      }
    })
    afterAll(async () => { if (client) { await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await client.end() } })
    beforeEach(async () => {
      t = Date.parse('2026-11-28T02:00:00Z')
      if (kind === 'pg') {
        await client!.query(`TRUNCATE ${['audit_logs', 'login_throttle', 'floor_deciders', 'floor_access', 'sessions', 'setup_tokens', 'floors', 'projects', 'accounts'].map((x) => `${schema}.${x}`).join(', ')} RESTART IDENTITY CASCADE`)
        store = new PgHubStore({ db: client!, schema })
      } else store = new MemoryHubStore()
      hub = createHub({ store, secret: SECRET, clock: () => new Date(t), publicUrl: 'https://hub.test' })
    })

    async function account(username: string, pw: string | null = 'correct-horse-battery', isSuper = false) {
      const a = await store.insertAccount({ username, nickname: username.toUpperCase(), password_hash: pw ? hubRules.hashPassword(pw) : null, is_super: isSuper, status: 'active', source: 'manual' })
      return a
    }
    const viewer = async (u: string) => (await hub.viewerFor((await hub.login(u, 'correct-horse-battery', '1.1.1.1')).token))!

    it('密碼只存雜湊；登入成功發 session，登出立刻失效', async () => {
      await account('alice')
      const a = await store.getAccountByUsername('alice')
      expect(a!.password_hash).toMatch(/^scrypt\$/)
      expect(a!.password_hash).not.toContain('correct-horse')
      const r = await hub.login('ALICE', 'correct-horse-battery', '1.1.1.1')
      expect(await hub.viewerFor(r.token)).toMatchObject({ username: 'alice', isSuper: false })
      await hub.logout(r.token)
      expect(await hub.viewerFor(r.token)).toBeNull()
    })

    it('帳號錯、密碼錯同一句、都計數；同帳號連錯 5 次鎖 15 分鐘（密碼對也擋），過了才放', async () => {
      await account('bob')
      await expect(hub.login('nobody', 'x', '2.2.2.2')).rejects.toThrow('帳號或密碼錯誤')
      for (let i = 0; i < 4; i++) await expect(hub.login('bob', 'wrong', `3.3.3.${i}`)).rejects.toThrow('帳號或密碼錯誤')
      await expect(hub.login('bob', 'wrong', '3.3.3.9')).rejects.toThrow('帳號或密碼錯誤') // 第 5 次：鎖
      await expect(hub.login('bob', 'correct-horse-battery', '4.4.4.4')).rejects.toThrow('登入失敗次數過多')
      expect((await store.listAudit(50)).some((x) => x.action === '登入鎖定' && x.target === 'bob')).toBe(true)
      t += 15 * 60_000 + 1000
      expect((await hub.login('bob', 'correct-horse-battery', '4.4.4.4')).token).toBeTruthy()
    })

    it('成功登入歸零帳號計數', async () => {
      await account('carol')
      for (let i = 0; i < 4; i++) await expect(hub.login('carol', 'wrong', `5.5.5.${i}`)).rejects.toThrow()
      await hub.login('carol', 'correct-horse-battery', '5.5.5.9')
      for (let i = 0; i < 4; i++) await expect(hub.login('carol', 'wrong', `6.6.6.${i}`)).rejects.toThrow('帳號或密碼錯誤')
      expect((await hub.login('carol', 'correct-horse-battery', '6.6.6.9')).token).toBeTruthy()
    })

    it('同 IP 一分鐘錯超過 10 次封 15 分鐘（換帳號也擋）；超過一分鐘的不累計', async () => {
      await account('dave')
      for (let i = 0; i < 10; i++) await expect(hub.login(`u${i}`, 'x', '7.7.7.7')).rejects.toThrow('帳號或密碼錯誤')
      await expect(hub.login('u10', 'x', '7.7.7.7')).rejects.toThrow('帳號或密碼錯誤') // 第 11 次：封
      await expect(hub.login('dave', 'correct-horse-battery', '7.7.7.7')).rejects.toThrow('登入失敗次數過多')
      expect((await hub.login('dave', 'correct-horse-battery', '8.8.8.8')).token).toBeTruthy()
      // 另一個 IP：每次隔 61 秒，不會被封
      for (let i = 0; i < 12; i++) { t += 61_000; await expect(hub.login(`w${i}`, 'x', '9.9.9.9')).rejects.toThrow('帳號或密碼錯誤') }
    })

    it('停用的帳號登不進、已有的 session 立刻失效；不能停用最後一位超管或自己', async () => {
      await account('root', 'correct-horse-battery', true)
      await account('erin')
      const root = await viewer('root')
      const s = await hub.login('erin', 'correct-horse-battery', '1.1.1.1')
      const erin = (await store.getAccountByUsername('erin'))!
      await hub.updateAccount(root, erin.id, { status: 'disabled' })
      expect(await hub.viewerFor(s.token)).toBeNull()
      await expect(hub.login('erin', 'correct-horse-battery', '1.1.1.2')).rejects.toThrow('帳號或密碼錯誤')
      await expect(hub.updateAccount(root, root.id, { is_super: false })).rejects.toThrow('不能拿掉自己')
    })

    it('一次性設定連結：用一次就失效、過期不能用、設好才能登入', async () => {
      await account('root', 'correct-horse-battery', true)
      const root = await viewer('root')
      const { account: f, setup } = await hub.createAccount(root, { username: 'Frank', nickname: '小法' })
      expect(f.password_hash).toBeNull()
      expect(setup.url).toBe(`https://hub.test/setup?t=${setup.token}`)
      await expect(hub.login('frank', '', '1.1.1.1')).rejects.toThrow('帳號或密碼錯誤')
      await expect(hub.completeSetup(setup.token, 'short', null)).rejects.toThrow('至少 10')
      await hub.completeSetup(setup.token, 'a-new-long-password', null)
      await expect(hub.completeSetup(setup.token, 'a-new-long-password', null)).rejects.toThrow('已經用過')
      expect((await hub.login('frank', 'a-new-long-password', '1.1.1.1')).token).toBeTruthy()
      const again = await hub.createSetupLink(f.id, 'root')
      t += 73 * 3600_000
      await expect(hub.completeSetup(again.token, 'another-long-password', null)).rejects.toThrow('連結無效')
    })

    async function building() {
      await account('root', 'correct-horse-battery', true)
      const root = await viewer('root')
      const a = await hub.registerProject({ key: 'alpha', name: 'Alpha', endpoint: 'https://alpha.test/office' })
      const b = await hub.registerProject({ key: 'beta', name: 'Beta' })
      const ua = await account('amy'), ub = await account('ben'), both = await account('cat')
      await hub.setAccess(root, ua.id, a.floor.key, true)
      await hub.setAccess(root, ub.id, b.floor.key, true)
      await hub.setAccess(root, both.id, a.floor.key, true)
      await hub.setAccess(root, both.id, b.floor.key, true)
      await hub.setDecider(root, ua.id, a.floor.key, true)
      return { root, a, b, ua, ub, both }
    }

    it('專案登記：第一層 100F、第二層 99F、風格挑沒用過的；再登記一次不重建、不再給金鑰', async () => {
      const { a, b } = await building()
      expect(a.created).toBe(true)
      expect(a.floor).toMatchObject({ key: 'alpha', floor_no: 100, style: 'loft', project_key: 'alpha' })
      expect(b.floor).toMatchObject({ floor_no: 99, style: 'studio' })
      expect(a.floor_secret).toMatch(/^[A-Za-z0-9_-]{40,}$/)
      const again = await hub.registerProject({ key: 'alpha', name: 'Alpha' })
      expect(again).toMatchObject({ created: false, floor_secret: null })
      expect(again.floor.floor_no).toBe(100)
      expect((await hub.registerProject({ key: 'alpha', name: 'Alpha', rotate_secret: true })).floor_secret).toBeTruthy()
      // 金鑰在資料庫是密文
      expect((await store.getProject('alpha'))!.floor_secret_enc).toMatch(/^v1\./)
      expect((await store.getProject('alpha'))!.floor_secret_enc).not.toContain(a.floor_secret!)
    })

    it('專案登記：接手空著的預留樓層；給的決定人 hub 有才加、順便開放那層', async () => {
      await account('root', 'correct-horse-battery', true)
      const root = await viewer('root')
      await hub.createFloor(root, { key: 'vacant-2', name: '預留', floor_no: 99, style: 'loft' })
      await account('owner_a')
      const r = await hub.registerProject({ key: 'gamma', name: 'Gamma', takeover: 'vacant-2', deciders: ['owner_a', 'ghost'] })
      expect(r.floor).toMatchObject({ key: 'vacant-2', floor_no: 99, project_key: 'gamma', name: 'Gamma' })
      expect(r.deciders).toEqual({ added: ['owner_a'], unknown: ['ghost'] })
      const fl = await hub.floorsFor((await viewer('owner_a')))
      expect(fl.map((f) => f.key)).toEqual(['vacant-2'])
      expect(fl[0].is_decider).toBe(true)
    })

    it('各專案互相看不到：只拿得到自己能進的樓層、只看得到那幾層的決定人；超管看全部', async () => {
      const { root } = await building()
      const amy = await hub.floorsFor(await viewer('amy'))
      expect(amy.map((f) => f.key)).toEqual(['alpha'])
      expect(amy[0]).toMatchObject({ endpoint: 'https://alpha.test/office', is_decider: true, can_enter: true })
      expect(amy[0].deciders.map((x) => x.username)).toEqual(['amy'])
      const ben = await hub.floorsFor(await viewer('ben'))
      expect(ben.map((f) => f.key)).toEqual(['beta'])
      expect(JSON.stringify(ben)).not.toContain('amy') // 看不到別層的決定人
      expect((await hub.floorsFor(await viewer('cat'))).map((f) => f.key)).toEqual(['alpha', 'beta'])
      expect((await hub.floorsFor(root)).map((f) => f.key)).toEqual(['alpha', 'beta'])
      // 帳號名單只有超管看得到
      await expect(hub.adminState(await viewer('cat'))).rejects.toThrow('只有超管')
      await expect(hub.createFloor(await viewer('cat'), { key: 'x', name: 'x', floor_no: 5 })).rejects.toThrow('只有超管')
    })

    it('樓層通行證：照那個專案自己的金鑰簽；別的專案的金鑰驗不過、過期驗不過', async () => {
      const { a, b } = await building()
      const amy = await hub.floorsFor(await viewer('amy'))
      const tok = amy[0].floor_token!
      expect(verifyFloorToken(tok, a.floor_secret!, { project: 'alpha', floor: 'alpha' }, t)).toMatchObject({ sub: 'amy', decider: true, super: false })
      expect(verifyFloorToken(tok, b.floor_secret!, {}, t)).toBeNull()
      expect(verifyFloorToken(tok, a.floor_secret!, { project: 'beta' }, t)).toBeNull()
      expect(verifyFloorToken(tok, a.floor_secret!, {}, t + 601_000)).toBeNull()
    })

    it('決定人要先能進那層；收回那層的權限，決定人也跟著拿掉', async () => {
      const { root, a, b, ua, ub } = await building()
      await expect(hub.setDecider(root, ub.id, a.floor.key, true)).rejects.toThrow('要先開放')
      await hub.setAccess(root, ua.id, a.floor.key, false)
      expect((await store.listDeciders()).some((x) => x.account_id === ua.id)).toBe(false)
      expect(await hub.floorsFor(await viewer('amy'))).toEqual([])
      expect(b).toBeTruthy()
    })

    it('樓層：代號／名稱／樓號檢查、啟用中樓號不能重複、protected 不能停用、停用的不出現在清單', async () => {
      await account('root', 'correct-horse-battery', true)
      const root = await viewer('root')
      await expect(hub.createFloor(root, { key: 'Bad Key', name: 'x', floor_no: 1 })).rejects.toThrow('代號')
      await expect(hub.createFloor(root, { key: 'k1', name: '', floor_no: 1 })).rejects.toThrow('名稱')
      await expect(hub.createFloor(root, { key: 'k1', name: 'x', floor_no: 101 })).rejects.toThrow('樓層要')
      await hub.createFloor(root, { key: 'home', name: '主專案', floor_no: 100, style: 'custom', protected: true })
      await expect(hub.createFloor(root, { key: 'k2', name: 'x', floor_no: 100 })).rejects.toThrow('樓層號已被用')
      await expect(hub.updateFloor(root, 'home', { active: false })).rejects.toThrow('不能停用')
      await hub.createFloor(root, { key: 'k3', name: '三', floor_no: 50 })
      await hub.updateFloor(root, 'k3', { active: false })
      await hub.createFloor(root, { key: 'k4', name: '四', floor_no: 50 }) // 停用的樓號可以再用
      expect((await hub.floorsFor(root)).map((f) => f.key)).toEqual(['home', 'k4'])
      expect((await hub.adminState(root)).styles).toContain('custom')
    })

    it('匯入：建專案、樓層、帳號（沒有密碼、每人一次性連結）、樓層權限與決定人；再匯一次只略過', async () => {
      const file = buildImportFile({
        floors: [{ key: 'home', name: '主專案', floor_no: 100, style: 'brand', project_key: 'home', active: true }, { key: 'vacant-2', name: '預留', floor_no: 99, style: 'loft', project_key: null, active: true }],
        accounts: [{ id: 1, username: 'Boss_A', nickname: '甲', status: 'active', role: 'super_admin', password_hash: 'SHOULD-NOT-COPY' }, { id: 2, username: 'staff', nickname: null, status: 'active', role: 'admin' }],
        access: [{ admin_id: 2, floor_key: 'home' }],
      }, { sourceDatabaseUrlEnv: 'X', floorsTable: 'a', accessTable: 'b', accountsTable: 'c', rolesTable: 'd', superRoles: ['super_admin'], accountsEnv: 'ACC', decidersEnv: { '*': 'DEC' }, protectedFloorsEnv: 'PROT' }, { ACC: 'boss_a,staff,missing', DEC: 'boss_a', PROT: 'home' })
      expect(JSON.stringify(file)).not.toContain('SHOULD-NOT-COPY')
      expect(file.notes).toContain('來源找不到帳號：missing')
      expect(file.deciders).toEqual({ home: ['boss_a'] })
      expect(file.floors.find((f) => f.key === 'home')!.protected).toBe(true)
      const r = await applyImport(hub, file)
      expect(r.projects).toEqual(['home'])
      expect(r.floors.sort()).toEqual(['home', 'vacant-2'])
      expect(r.accounts.map((a) => a.username)).toEqual(['boss_a', 'staff'])
      expect(r.floor_secrets.home).toBeTruthy()
      const boss = (await store.getAccountByUsername('boss_a'))!
      expect(boss).toMatchObject({ is_super: true, password_hash: null, source: 'import' })
      await hub.completeSetup(r.accounts[0].setup_token, 'boss-new-password', null)
      await hub.completeSetup(r.accounts[1].setup_token, 'staff-new-password', null)
      const staff = (await hub.viewerFor((await hub.login('staff', 'staff-new-password', '1.1.1.1')).token))!
      const fl = await hub.floorsFor(staff)
      expect(fl.map((f) => f.key)).toEqual(['home'])
      expect(fl[0].deciders.map((x) => x.username)).toEqual(['boss_a'])
      expect(verifyFloorToken(fl[0].floor_token!, r.floor_secrets.home, { project: 'home' }, t)).toBeTruthy()
      const again = await applyImport(hub, file)
      expect(again.projects).toEqual([])
      expect(again.skipped.length).toBeGreaterThan(0)
    })
  })
}
suite('memory')
suite('pg')

describe('office-hub 規則', () => {
  it('nextFloorNo 從頂樓往下挑空的；nextStyle 挑沒用過的', () => {
    expect(nextFloorNo([])).toBe(100)
    expect(nextFloorNo([100, 99, 97])).toBe(98)
    expect(nextFloorNo(Array.from({ length: 100 }, (_, i) => i + 1))).toBeNull()
    expect(nextStyle(['loft'])).toBe('studio')
    expect(nextStyle(['loft', 'studio', 'garden', 'night'])).toBe('loft')
  })
  it('通行證：竄改內容就驗不過', () => {
    const tok = signFloorToken({ sub: 'a', name: null, floor: 'f', project: 'p', decider: false, super: false }, 's1', 0)
    const [v, body, sig] = tok.split('.')
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), super: true })).toString('base64url')
    expect(verifyFloorToken(`${v}.${forged}.${sig}`, 's1', {}, 0)).toBeNull()
    expect(verifyFloorToken(tok, 's1', {}, 0)).toBeTruthy()
  })
  it('主金鑰太短不啟動', () => {
    expect(() => createHub({ store: new MemoryHubStore(), secret: 'short' })).toThrow('至少 32')
  })
})

describe('辦公室斷線退回（resolveFloors）', () => {
  const home = homeFloorDefault({ key: 'home', name: '主專案', floor_no: 100, style: 'brand' })
  const other: HubFloor = { key: 'beta', name: 'Beta', floor_no: 99, style: 'loft', project_key: 'beta', can_enter: true, endpoint: null, deciders: [], is_decider: false, floor_token: 'tok' }
  it('hub 回得到：用 hub 的、記住一份（不存通行證）、主專案那層一定在', () => {
    const r = resolveFloors({ ok: true, floors: [other] }, null, home, 1000)
    expect(r.result).toMatchObject({ source: 'hub', stale: false })
    expect(r.result.floors.map((f) => f.key)).toEqual(['home', 'beta'])
    expect(r.cache!.floors[0].floor_token).toBeNull()
  })
  it('連不上：用最後記住的（七天內）；太舊或沒有：只給主專案那層', () => {
    const cache = { at: 1000, floors: [other] }
    expect(resolveFloors({ ok: false, status: null }, cache, home, 2000).result).toMatchObject({ source: 'cache', stale: true })
    expect(resolveFloors({ ok: false, status: 503 }, cache, home, 2000).result.floors.map((f) => f.key)).toEqual(['home', 'beta'])
    const old = resolveFloors({ ok: false, status: null }, cache, home, 1000 + CACHE_MAX_AGE_MS + 1).result
    expect(old).toMatchObject({ source: 'home', stale: true })
    expect(old.floors.map((f) => f.key)).toEqual(['home'])
    expect(resolveFloors({ ok: false, status: null }, null, home).result.floors.map((f) => f.key)).toEqual(['home'])
  })
  it('session 失效（401）：不退回，請重新登入', () => {
    expect(resolveFloors({ ok: false, status: 401 }, { at: Date.now(), floors: [other] }, home).result).toMatchObject({ reloginRequired: true, floors: [] })
  })
})
