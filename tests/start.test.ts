/**
 * 一鍵啟動（ai-team-kit start）：init 開好的專案 → 內建資料庫 → 假 Telegram：第一次印綁定碼 → /bind → 待確認推到 Telegram →
 * 回覆「同意」真的執行 → 儀表板打得開、別人打不開。全部在本機，不連外。
 */
import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { initProject } from '../packages/core/cli/init'
import { startTeam } from '../packages/core/server/start'

const TOKEN = '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz'

/** 假 Telegram：getUpdates 每次吐出排隊的訊息；記下送出去的訊息 */
function fakeTelegram() {
  const sent: { chat: string; text: string }[] = []
  const queue: { text: string; reply?: string }[] = []
  let id = 1
  const fetch = (async (url: string, init?: { body?: string }) => {
    const method = url.split('/').pop()!
    const body = init?.body ? JSON.parse(init.body) : {}
    const ok = (result: unknown) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) })
    if (method === 'getMe') return ok({ id: 1, username: 'test_team_bot', first_name: 'Team' })
    if (method === 'deleteWebhook') return ok(true)
    if (method === 'sendMessage') { sent.push({ chat: String(body.chat_id), text: body.text }); return ok({}) }
    if (method === 'getUpdates') {
      const out = queue.splice(0).map((q) => ({ update_id: id++, message: { text: q.text, chat: { id: 777 }, from: { id: 42 }, reply_to_message: q.reply ? { text: q.reply } : undefined } }))
      return ok(out)
    }
    return { ok: false, status: 404, json: async () => ({ ok: false, description: 'nope' }) }
  }) as unknown as typeof globalThis.fetch
  return { fetch, sent, queue }
}

describe('ai-team-kit start（一鍵啟動，全部在本機）', () => {
  it('綁定 → 待確認推到 Telegram → 回「同意」真的執行；儀表板只有自己打得開', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-start-'))
    const dir = join(root, 'shop')
    const state = join(root, '.state')
    initProject({ dir, name: 'Shop', key: 'shop', deciders: ['boss'], pack: 'general', notify: ['telegram'], ai: ['auto'], kitSpec: `file:${resolve('.')}`, stateDir: state })
    mkdirSync(join(dir, 'node_modules', '@baconaiplayer'), { recursive: true })
    symlinkSync(resolve('.'), join(dir, 'node_modules', '@baconaiplayer', 'ai-team-kit'))
    const tg = fakeTelegram()
    const env = { KIT_STATE_DIR: state, TELEGRAM_BOT_TOKEN: TOKEN, PATH: '/nonexistent', HOME: root }
    const logs: string[] = []

    // 第一次：印綁定碼、儀表板網址
    const a = await startTeam({ cwd: dir, env, once: true, port: 0, fetch: tg.fetch, log: (s) => logs.push(s) })
    const code = logs.join('\n').match(/\/bind (\d{6})/)?.[1]
    expect(code).toBeTruthy()
    expect(logs.join('\n')).toMatch(/Telegram：@test_team_bot 已連上/)
    expect(logs.join('\n')).toMatch(/資料庫：內建/)
    void a

    // 第二次：老闆在 Telegram 傳 /bind → 綁好；團隊做一件要老闆同意的事 → 推到 Telegram
    tg.queue.push({ text: `/bind ${code}` })
    let ran = 0
    const b = await startTeam({ cwd: dir, env, once: false, port: 0, fetch: tg.fetch, log: (s) => logs.push(s), tickMs: 3_600_000 })
    await new Promise((r) => setTimeout(r, 300))
    expect(tg.sent.find((m) => /綁定好了/.test(m.text))).toBeTruthy()
    b.core.registerAction('buy_ads', { costs: true, run: async () => { ran++; return { cost: 80 } } })
    b.core.defineRole({ ...b.core.getRole('coo')!, tools: { ...b.core.getRole('coo')!.tools, buy_ads: 'L1' }, budgetMonth: 1000 })
    const r = await b.core.act('coo', 'buy_ads', {}, { estimatedCost: 80, summary: '買 IG 廣告 80 元' })
    expect(r.status).toBe('awaiting_approval')
    const ask = tg.sent.find((m) => /【待確認 [A-F0-9]{6}】.*買 IG 廣告 80 元/.test(m.text))
    expect(ask?.chat).toBe('777')

    // 老闆回覆那則「同意」→ 真的執行
    tg.queue.push({ text: '同意', reply: ask!.text })
    await new Promise((r) => setTimeout(r, 1500))
    expect(ran).toBe(1)
    expect(tg.sent.some((m) => /【同意 .+】已執行/.test(m.text))).toBe(true)

    // 儀表板：用印出來的網址（帶一次性 token）才進得去
    const url = logs.filter((l) => /儀表板/.test(l)).pop()!.match(/http:\/\/\S+/)![0]
    const base = url.split('/?')[0]
    expect((await fetch(`${base}/`)).status).toBe(403)
    const first = await fetch(url, { redirect: 'manual' })
    expect(first.status).toBe(302)
    const cookie = first.headers.get('set-cookie')!.split(';')[0]
    const page = await fetch(`${base}/`, { headers: { cookie } })
    expect(page.status).toBe(200)
    expect(await page.text()).toMatch(/Shop · AI 團隊/)
    expect((await fetch(`${base}/decide`, { method: 'POST', headers: { cookie, origin: 'http://evil.example' }, body: 'id=x&action=approve' })).status).toBe(403)
    await b.stop()
  }, 120_000)
})

describe('telegram setup', () => {
  it('token 對才寫進設定檔（取代註解那行、權限 600）；格式不對直接拒絕', async () => {
    const { setupTelegram } = await import('../packages/core/server/telegram')
    const { readFileSync, writeFileSync, statSync } = await import('node:fs')
    const dir = mkdtempSync(join(tmpdir(), 'kit-tg-'))
    const envFile = join(dir, 'env')
    writeFileSync(envFile, 'A=1\n# TELEGRAM_BOT_TOKEN=\nB=2\n')
    const tg = fakeTelegram()
    expect(await setupTelegram({ token: TOKEN, envFile, fetch: tg.fetch as never })).toEqual({ bot: 'test_team_bot' })
    expect(readFileSync(envFile, 'utf8')).toBe(`A=1\nTELEGRAM_BOT_TOKEN=${TOKEN}\nB=2\n`)
    if (process.platform !== 'win32') expect(statSync(envFile).mode & 0o777).toBe(0o600)
    await expect(setupTelegram({ token: 'not-a-token', envFile, fetch: tg.fetch as never })).rejects.toThrow(/格式不對/)
  })
})

describe('ai-team-kit start（英文專案）', () => {
  it('init --lang en → 啟動訊息、綁定、待確認都是英文；回 "approve" 一樣會執行', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-start-en-'))
    const dir = join(root, 'cafe')
    const state = join(root, '.state')
    initProject({ dir, name: 'Cafe', key: 'cafe', deciders: ['boss'], pack: 'services', notify: ['telegram'], ai: ['auto'], kitSpec: `file:${resolve('.')}`, stateDir: state, locale: 'en' })
    mkdirSync(join(dir, 'node_modules', '@baconaiplayer'), { recursive: true })
    symlinkSync(resolve('.'), join(dir, 'node_modules', '@baconaiplayer', 'ai-team-kit'))
    const tg = fakeTelegram()
    const env = { KIT_STATE_DIR: state, TELEGRAM_BOT_TOKEN: TOKEN, PATH: '/nonexistent', HOME: root }
    const logs: string[] = []
    await startTeam({ cwd: dir, env, once: true, port: 0, fetch: tg.fetch, log: (s) => logs.push(s) })
    const text = logs.join('\n')
    expect(text).toMatch(/Telegram: @test_team_bot connected/)
    expect(text).toMatch(/Database: built-in/)
    const code = text.match(/\/bind (\d{6})/)?.[1]
    expect(code).toBeTruthy()

    tg.queue.push({ text: `/bind ${code}` })
    let ran = 0
    const b = await startTeam({ cwd: dir, env, port: 0, fetch: tg.fetch, log: (s) => logs.push(s), tickMs: 3_600_000 })
    await new Promise((r) => setTimeout(r, 300))
    b.core.registerAction('send_coupon', { ownerType: 'customer_rights', run: async () => { ran++; return {} } })
    b.core.defineRole({ ...b.core.getRole('coo')!, tools: { ...b.core.getRole('coo')!.tools, send_coupon: 'L3' } })
    const r = await b.core.act('coo', 'send_coupon', { to: 50 }, { summary: 'send a birthday coupon to 50 regulars' })
    expect(r.status).toBe('awaiting_approval')
    const ask = tg.sent.find((m) => /^\[Approval [A-F0-9]{6}\] .* wants to: send a birthday coupon/.test(m.text))
    expect(ask).toBeTruthy()
    tg.queue.push({ text: 'approve', reply: ask!.text })
    await new Promise((r) => setTimeout(r, 1500))
    expect(ran).toBe(1)
    await b.stop()
  }, 120_000)
})

describe('在對話框操作團隊（status／ask／approvals／approve）', () => {
  it('團隊上班時，指令都經過本機 API；金鑰不對進不去；沒在上班會說怎麼開', async () => {
    const { teamCommand } = await import('../packages/core/cli/team-commands')
    const { readServerInfo, serverInfoFile, callServer } = await import('../packages/core/server/control')
    const root = mkdtempSync(join(tmpdir(), 'kit-cmd-'))
    const dir = join(root, 'studio')
    const state = join(root, '.state')
    initProject({ dir, name: 'Studio', key: 'studio', deciders: ['boss'], pack: 'general', notify: ['none'], ai: ['auto'], kitSpec: `file:${resolve('.')}`, stateDir: state })
    mkdirSync(join(dir, 'node_modules', '@baconaiplayer'), { recursive: true })
    symlinkSync(resolve('.'), join(dir, 'node_modules', '@baconaiplayer', 'ai-team-kit'))
    const env = { KIT_STATE_DIR: state, PATH: '/nonexistent', HOME: root }
    const run = async (cmd: string, ...rest: string[]) => { const lines: string[] = []; const code = await teamCommand(cmd, rest, dir, env, (l) => lines.push(l)); return { code, out: lines.join('\n') } }

    expect((await run('status')).out).toMatch(/團隊沒在上班/)
    const team = await startTeam({ cwd: dir, env, port: 0, log: () => undefined, tickMs: 3_600_000 })
    const info = readServerInfo(serverInfoFile(join(state, 'studio')))!
    expect(info.port).toBe(team.dashboard.port)
    await expect(callServer({ ...info, token: 'wrong' }, '/api/status')).rejects.toThrow(/401/)

    expect((await run('status')).out).toMatch(/「Studio」8 位員工/)
    expect((await run('ask', '幫我寫這個月的電子報')).out).toMatch(/交給營運長了/)
    expect((await run('asks')).out).toMatch(/幫我寫這個月的電子報（營運長）/)
    // 團隊在子任務底下回覆：asks 要印出回覆的內容，不是只有收尾摘要
    const ask = (await team.store.listTasks({ type: 'owner_chat', limit: 1 }))[0]
    await team.core.createTask({ createdBy: 'coo', assignee: 'assistant', type: 'delegated', title: '寫電子報', parentTaskId: ask.id, payload: { chat: [{ at: new Date().toISOString(), by: 'assistant', text: '標題建議：十一月的三件好事' }] } })
    await team.store.updateTask(ask.id, { status: 'done', result: { summary: '依子任務結果收尾' } as never })
    expect((await run('asks')).out).toMatch(/特助：標題建議：十一月的三件好事/)

    team.core.registerAction('refund', { run: async () => ({ ok: true }) })
    team.core.defineRole({ ...team.core.getRole('coo')!, tools: { ...team.core.getRole('coo')!.tools, refund: 'L3' } })
    const r = await team.core.act('coo', 'refund', { order: 'A1', amount: 1200 }, { summary: '退 1200 給客人 A' })
    if (r.status !== 'awaiting_approval') throw new Error('要送待確認')
    const ap = await run('approvals')
    expect(ap.out).toMatch(new RegExp(`【${r.shortCode}】`))
    expect(ap.out).toMatch(/實際會執行：refund \{"order":"A1","amount":1200\}/)
    expect((await run('reject', r.shortCode)).out).toMatch(/要寫原因/)
    expect((await run('approve', r.shortCode)).out).toMatch(/已執行/)
    expect((await run('approvals')).out).toMatch(/沒有等你決定的事/)
    expect((await run('doctor')).code).toBe(1) // doctor 不是 teamCommand，回 1 不處理
    const { main } = await import('../packages/core/cli/main')
    const dl: string[] = []
    const ow = process.stdout.write.bind(process.stdout)
    ;(process.stdout as unknown as { write: (s: string) => boolean }).write = (s: string) => { dl.push(String(s)); return true }
    try { await main(['doctor'], env, dir) } finally { (process.stdout as unknown as { write: typeof ow }).write = ow }
    expect(dl.join('')).toMatch(/地端工人有心跳/)
    expect(dl.join('')).not.toMatch(/要設 AITEAM_DATABASE_URL/)
    expect(dl.join('')).toMatch(/綠  排程都在跑/)
    await team.stop()
    expect(readServerInfo(serverInfoFile(join(state, 'studio')))).toBeNull()
  }, 120_000)
})
