/** 語言包：指令列（doctor、init --lang、schedule、ai detect、匯出匯入、主選單）與 office-hub（畫面、API 錯誤、指令列、setup）的英文 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runDoctor, cli, CORE_DUTY_JOBS, exportTeam, importTeam } from '../packages/core'
import { setup } from './helpers/setup'
import { initCommand, initProject, checkText, packLabel } from '../packages/core/cli/init'
import { scheduleFiles, writeSchedule } from '../packages/core/cli/schedule'
import { aiDetectText } from '../packages/core/cli/aiDetect'
import { main } from '../packages/core/cli/main'
import { upgradePlan } from '../packages/core/cli/upgrade'
import { agentMarkdown } from '../packages/core/cli/agentDocs'
import { createHub, MemoryHubStore, startHubServer, hubRules, createHubClient } from '../packages/hub'
import { adminPage, setupPage } from '../packages/hub/ui'
import { hubErrorText, localeFromAcceptLanguage } from '../packages/hub/messages'
import { hubSetup } from '../packages/hub/setup'
import { buildImportFile } from '../packages/hub/importer'
import { main as hubMain } from '../packages/hub/cli'
import { setLocale } from '../packages/core/i18n'

const capture = async (fn: () => Promise<unknown>) => {
  const lines: string[] = []
  const orig = process.stdout.write.bind(process.stdout)
  process.stdout.write = ((s: string) => { lines.push(String(s)); return true }) as typeof process.stdout.write
  try { await fn() } finally { process.stdout.write = orig }
  return lines.join('')
}

describe('指令列英文', () => {
  it('doctor：專案 locale en → 每一行英文、修法英文；zh-TW 照舊', async () => {
    const { store, project, role } = await setup({ locale: 'en' }, { id: 'sre', title: 'SRE', flagKey: 'agent_sre', tools: {} })
    const r = await runDoctor({ store, project, roles: [role], env: { ANTHROPIC_API_KEY: 'x', OPENROUTER_API_KEY: 'y' }, duty: CORE_DUTY_JOBS.filter((j) => j.key === 'backup') })
    const names = r.checks.map((c) => c.name)
    expect(names).toEqual(expect.arrayContaining(['All flag rows exist', 'Local worker heartbeat', 'Scheduled jobs running', 'AI keys']))
    expect(r.checks.find((c) => c.name === 'AI keys')!.detail).toBe('keys for: Anthropic, OpenRouter (ANTHROPIC_API_KEY, OPENROUTER_API_KEY)')
    expect(r.checks.find((c) => c.name === 'Local worker heartbeat')!.detail).toBe('never reported')
    const text = cli.doctorText(r, 'en')
    expect(text).toMatch(/^RED  All flag rows exist: \d+ missing: /m)
    expect(text).toMatch(/Fix: Run agents:sync once/)
    expect(text.split('\n').at(-1)).toBe('Some checks are red')
    // 排程那行的工作名稱與狀況來自職責總表（duty 模組），其他行都要是英文
    expect(text.replace(/^RED  Scheduled jobs running.*$/m, '')).not.toMatch(/[一-龥]/)
  })

  it('init --lang en：aiteam.config.ts 寫 locale "en"；下一步、INSTALL.txt、設定檔註解、commit 都是英文', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-i18n-'))
    const dest = join(root, 'bakery')
    const state = join(root, '.state')
    const lines: string[] = []
    expect(await initCommand([dest, '--name', 'Bakery', '--deciders', 'boss', '--pack', 'services', '--notify', 'telegram', '--lang', 'en', '--yes', '--kit-spec', `file:${resolve('.')}`, '--state-dir', state], root, (l) => lines.push(l), false)).toBe(0)
    const out = lines.join('\n')
    expect(out).toMatch(/^New project created: .*bakery \(key bakery, Services \(food, consulting, studio…\), 11 agents\)/)
    expect(out).toMatch(/Next steps:\n  1\. cd .* && npm install\n  2\. npx ai-team-kit start --background .*\n  3\. Database: nothing to set up, the built-in one is used/)
    expect(out).toMatch(/Start automatically at boot \(optional, install only when the owner says so\)/)
    expect(readFileSync(join(dest, 'aiteam.config.ts'), 'utf8')).toMatch(/locale: "en",/)
    const env = readFileSync(join(state, 'bakery', 'env'), 'utf8')
    expect(env).toMatch(/^# Local settings for Bakery \(not in the repo/)
    expect(readFileSync(join(dest, 'agents', 'index.ts'), 'utf8')).toMatch(/The AI team of Bakery \(pack: Services/)
    const sched = readdirFirst(join(dest, 'worker', 'schedule'))
    expect(readFileSync(join(dest, 'worker', 'schedule', sched, 'INSTALL.txt'), 'utf8')).toMatch(/^Install \(only when the owner says so; run inside this folder\):/)
    expect(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: dest }).toString().trim()).toMatch(/^New project: Bakery \(ai-team-kit .+, Services/)
    // 沒給 --lang（C.UTF-8 之類認不得的系統語言）→ zh-TW
    const zh = initProject({ dir: join(root, 'zh'), name: 'zh shop', deciders: ['boss'], pack: 'general', notify: ['none'], ai: ['auto'], kitSpec: 'file:/x', stateDir: state, dry: true })
    expect(zh.locale).toBe('zh-TW')
    expect(zh.next[1]).toMatch(/^npx ai-team-kit start --background（/)
    expect(zh.next[2]).toMatch(/^資料庫：不用設定/)
  })

  it('init 的錯誤訊息照語言；--lang 不認得就擋', async () => {
    expect(() => checkText('Name', '', 10, 'en')).toThrow("Name can't be empty")
    const base = { dir: join(tmpdir(), 'nope-i18n'), name: 'ok', deciders: ['boss'], pack: 'nope', notify: ['none'], ai: ['auto'], kitSpec: 'file:/x', dry: true, locale: 'en' as const }
    expect(() => initProject(base)).toThrow(/^Pack must be one of general \/ software/)
    expect(() => initProject({ ...base, pack: 'general', deciders: [] })).toThrow(/At least one decider/)
    expect(packLabel('content', 'en')).toBe('Content / creator')
    expect(packLabel('content')).toBe('內容／自媒體')
    await expect(initCommand(['x', '--name', 'a', '--lang', 'fr', '--yes'], tmpdir(), () => undefined, false)).rejects.toThrow(/--lang/)
  })

  it('schedule：說明、單元描述、INSTALL.txt 英文', () => {
    const base = { key: 'cafe-demo', node: '/usr/bin/node', kitBin: '/k/bin/ai-team-kit.mjs', envFile: '/home/me/env', locale: 'en' as const }
    const lin = scheduleFiles({ ...base, platform: 'linux' })
    expect(lin.notes[0]).toBe('To run without being logged in (cloud VM, server): loginctl enable-linger $USER')
    expect(lin.files[0].content).toMatch(/Description=AI team cafe-demo: dev/)
    expect(scheduleFiles({ ...base, platform: 'windows' }).notes.join()).toMatch(/WSL2/)
    expect(scheduleFiles({ ...base, platform: 'cron' }).files[0].content).toMatch(/^# Schedule for AI team cafe-demo/)
    expect(() => scheduleFiles({ ...base, platform: 'cron', key: 'Bad Key' })).toThrow('Invalid project key: Bad Key')
    const dir = mkdtempSync(join(tmpdir(), 'kit-sched-en-'))
    writeSchedule(dir, lin, 'en')
    const txt = readFileSync(join(dir, 'INSTALL.txt'), 'utf8')
    expect(txt).toMatch(/^Install \(only when the owner says so/)
    expect(txt).toMatch(/\n\nRemove:\n/)
    expect(txt).toMatch(/\nNotes:\n  - To run without/)
  })

  it('ai detect：英文重排（CLI、本機伺服器名稱換英文）；zh-TW 用原本的 summary', () => {
    const r = {
      summary: '原本的中文',
      sources: [
        { id: 'local8000', kind: 'local' as const, label: '本機模型伺服器（:8000）', models: ['m1'], pick: {}, note: '本機，不花錢、資料不出這台電腦' },
        { id: 'claude-cli', kind: 'cli' as const, label: 'Claude（訂閱，claude -p）', models: ['haiku', 'sonnet', 'opus'], pick: {} },
      ],
      models: { light: [{ provider: 'claude-cli', model: 'haiku' }], standard: [], heavy: [{ provider: 'local8000', model: '' }] },
      codingAgent: { id: 'claude', bin: '/x/claude', sandbox: 'verified' as const },
    }
    expect(aiDetectText(r as never)).toBe('原本的中文')
    expect(aiDetectText(r as never, 'en')).toBe([
      'Found 2 AI sources:',
      '  - Claude (subscription, claude -p) (3 models)',
      '  - Local model server (:8000) (1 model): local, free, data stays on this computer',
      'Light → claude-cli/haiku',
      'Standard → (none)',
      'Heavy → local8000/default',
      'Coding: claude (sandbox verified)',
    ].join('\n'))
    expect(aiDetectText({ ...r, sources: [] } as never, 'en')).toMatch(/^No AI found on this computer/)
  })

  it('主選單與用法錯誤：--lang en', async () => {
    try {
      const help = await capture(() => main(['--lang', 'en', 'help'], {}))
      expect(help).toMatch(/^ai-team-kit <command>/)
      expect(help).toMatch(/doctor {12}health check/)
      await expect(main(['--lang', 'en', 'worker', 'nope'], {})).rejects.toThrow('Usage: ai-team-kit worker dev|release|backup')
      await expect(main(['ai', 'nope'], { AITEAM_LANG: 'en' })).rejects.toThrow('Usage: ai-team-kit ai detect')
    } finally { setLocale(null) }
  })

  it('匯出匯入：錯誤與紀錄照專案語言', async () => {
    const { core, store } = await setup({ locale: 'en' })
    const data = await exportTeam(core)
    await expect(importTeam(core, { ...data, version: 99 }, 'x')).rejects.toThrow('Unknown export file version 99')
    await store.setSetting('kpi', 'target:k', { target: 1, stretch: 2 })
    const r = await importTeam(core, { ...data, from: 'other', kpi_targets: [{ key: 'k', target: 3, stretch: 4 }] }, 'x')
    expect(r.kpi).toBe(1)
    expect(((await store.getSetting('kpi', 'target:k'))?.value as { reason: string }).reason).toBe('imported from other')
  })

  it('升級擋下的原因、子代理說明書也有英文版', () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'kit-up-'))
    writeFileSync(join(projectDir, 'a.md'), 'no markers here')
    const plan = upgradePlan({ projectDir, manifest: { kit_managed: ['a.md#kit-block'], project_state: [] }, files: { 'a.md': '<!-- ai-team-kit:begin -->x<!-- ai-team-kit:end -->' }, lock: {}, locale: 'en' })
    expect(plan.blocked).toEqual([{ path: 'a.md', why: 'The kit-managed section is missing (the begin/end markers were removed)' }])
    const md = agentMarkdown({ id: 'auditor', title: 'Auditor', department: 'Audit', duties: ['Check the books.'], kpis: ['accuracy'] } as never, 'en')
    expect(md).toMatch(/^---\nname: \{\{KEY\}\}-auditor\ndescription: \{\{NAME\}\}'s Auditor \(Audit\)\. Handles: check the books\. Hand this kind of work to them \(read-only/)
    expect(md).toMatch(/<!-- ai-team-kit:begin -->\nYou are the Auditor/)
    expect(md).not.toMatch(/[一-龥]/)
  })
})

function readdirFirst(dir: string): string {
  return readdirSync(dir)[0]
}

describe('office-hub 英文', () => {
  const SERVICE = 'service-key-'.padEnd(32, 's')
  let server: Server
  let base = ''
  const store = new MemoryHubStore()
  const hub = createHub({ store, secret: 'i18n-secret-'.padEnd(40, 'h') })
  beforeAll(async () => {
    await store.insertAccount({ username: 'staff', nickname: null, password_hash: hubRules.hashPassword('staff-password-1'), is_super: false, status: 'active', source: 'manual' })
    server = await startHubServer({ hub, serviceKey: SERVICE, port: 0 })
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  it('畫面：Accept-Language en → 英文頁；預設 zh-TW；頁面的程式碼能解析、沒有殘留中文', async () => {
    const en = await (await fetch(`${base}/`, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } })).text()
    expect(en).toContain('<html lang="en">')
    expect(en).toContain('<h1>Office floor admin</h1>')
    const zh = await (await fetch(`${base}/`, { headers: { 'Accept-Language': 'zh-TW,zh;q=0.9' } })).text()
    expect(zh).toContain('辦公室樓層管理')
    for (const l of ['zh-TW', 'en'] as const) for (const p of [adminPage(l), setupPage(l)]) {
      const js = p.slice(p.indexOf('<script>') + 8, p.lastIndexOf('</script>'))
      expect(() => new Function(js)).not.toThrow()
      if (l === 'en') expect(p.replace(/<style>[\s\S]*?<\/style>/, '').replace(/const L=.*?;const LOC/, '')).not.toMatch(/[一-龥]/)
    }
    expect(setupPage('en')).toContain('placeholder="New password (at least 10 characters)"')
  })

  it('API 錯誤：照 Accept-Language 換英文；不帶就 zh-TW', async () => {
    const login = (lang?: string) => fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(lang ? { 'Accept-Language': lang } : {}) }, body: JSON.stringify({ username: 'staff', password: 'nope', mode: 'token' }) })
    expect((await (await login('en')).json() as { error: string }).error).toBe('Wrong username or password')
    expect((await (await login()).json() as { error: string }).error).toBe('帳號或密碼錯誤')
    const r = await fetch(`${base}/api/floors`, { headers: { 'Accept-Language': 'en' } })
    expect(r.status).toBe(401)
    expect((await r.json() as { error: string }).error).toBe('Please sign in again')
    // 辦公室用戶端：locale en 就帶 Accept-Language: en；連不上也是英文
    const c = createHubClient({ baseUrl: base, locale: 'en' })
    expect(await c.login('staff', 'nope')).toMatchObject({ ok: false, status: 401, error: 'Wrong username or password' })
    expect(await createHubClient({ baseUrl: 'http://127.0.0.1:1', locale: 'en', timeoutMs: 500 }).login('a', 'b')).toMatchObject({ ok: false, error: "Can't reach the floor admin (office-hub)" })
  })

  it('錯誤對照、語言偵測', () => {
    expect(hubErrorText('至少要留一位超管', 'en')).toBe('At least one super admin must remain')
    expect(hubErrorText('密碼至少 10 個字', 'en')).toBe('Passwords need at least 10 characters')
    expect(hubErrorText('至少要留一位超管', 'zh-TW')).toBe('至少要留一位超管')
    expect(hubErrorText('something else', 'en')).toBe('something else')
    expect(localeFromAcceptLanguage('fr-FR,en;q=0.8')).toBe('en')
    expect(localeFromAcceptLanguage('*')).toBeNull()
  })

  it('setup、匯入檔注意事項、指令列：英文', async () => {
    const state = mkdtempSync(join(tmpdir(), 'hub-en-'))
    const r = hubSetup({ stateDir: state, platform: 'linux', hostname: 'hub.example.test', locale: 'en' })
    expect(r.notes.join('\n')).toMatch(/^Created .*hub\.env: remember to fill in HUB_DATABASE_URL/)
    expect(r.install[0]).toMatch(/# fill in HUB_DATABASE_URL in /)
    expect(() => hubSetup({ stateDir: state, hostname: 'bad host', locale: 'en' })).toThrow('Invalid hostname: bad host')
    const f = buildImportFile({ floors: [], accounts: [], access: [] }, { accountsEnv: 'ACC', decidersEnv: {}, protectedFloorsEnv: 'P' } as never, { ACC: 'ghost' }, new Date(), 'en')
    expect(f.notes).toEqual(['Account not found in the source: ghost'])
    const out = await capture(() => hubMain(['--lang', 'en', 'setup', '--platform', 'linux', '--hostname', 'hub.example.test'], { KIT_STATE_DIR: state }))
    expect(out).toMatch(/^== office-hub install prep \(dry run, add --apply to write\) ==/)
    expect(out).toMatch(/Next \(install only when the owner says so\):/)
    expect(await capture(() => hubMain(['help'], { HUB_LANG: 'en' }))).toMatch(/^Usage: office-hub setup\|serve/)
    await expect(hubMain(['bootstrap'], { HUB_LANG: 'en', HUB_STORE: 'memory', HUB_SECRET: 'x'.repeat(40) })).rejects.toThrow('Usage: office-hub bootstrap <username> [nickname]')
  })
})
