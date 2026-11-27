/**
 * K3-5／K3-6：init（新專案：本機 git、不碰 GitHub、排程只產檔；已有專案：只新增不覆蓋）、doctor、匯出匯入、辦公室接口。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { exportTeam, importTeam, officeSnapshot, runDoctor, cli, INBOX_TOOLS, CORE_DUTY_JOBS, MemoryStore, createAgentCore, defineProject } from '../packages/core'
import { baseRole, setup } from './helpers/setup'
import { fillTemplate, initCommand, initProject } from '../packages/core/cli/init'
import { loadRolesFromDir } from '../packages/core/agentCore/agentsSync'


function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (f.name === '.git' || f.name === 'node_modules') continue
    const p = join(dir, f.name)
    if (f.isDirectory()) walk(p, out); else out.push(p)
  }
  return out
}

describe('ai-team-kit init（取代 create.sh／join.sh，純 Node）', () => {
  const quiet = () => undefined
  it('空資料夾 → 新專案：dev 分支、範本換好、行業包只放那幾位、模組引用、金鑰檔在外面、排程只產檔、員工檔載得起來', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-init-'))
    const dest = join(root, 'cafe-demo')
    const state = join(root, '.state')
    const r = initProject({ dir: dest, name: "Joe's 山海咖啡", purpose: '社區咖啡店', deciders: ['boss_a', 'boss_b'], pack: 'services', notify: ['telegram'], ai: ['claude-cli', 'ollama'], kitSpec: `file:${resolve('.')}`, stateDir: state })
    expect(r).toMatchObject({ mode: 'new', key: 'joe-s', pack: 'services' })
    const g = (...a: string[]) => execFileSync('git', a, { cwd: dest }).toString().trim()
    expect(g('rev-parse', '--abbrev-ref', 'HEAD')).toBe('dev')
    expect(g('remote')).toBe('')
    expect(JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8')).dependencies['@baconaiplayer/ai-team-kit']).toBe(`file:${resolve('.')}`)
    const cfg = readFileSync(join(dest, 'aiteam.config.ts'), 'utf8')
    expect(cfg).toContain(`name: "Joe's 山海咖啡"`) // 引號安全
    expect(cfg).toContain('deciders: ["boss_a", "boss_b"]')
    expect(readFileSync(join(dest, 'agents/index.ts'), 'utf8')).toContain('export const roles = [coo, assistant, pm, ops_pm, cto, auditor, budget, compliance, cs, crm, social]')
    expect(readFileSync(join(dest, 'agents/cs.ts'), 'utf8')).toMatch(/enabledByDefault: true/)
    expect(existsSync(join(dest, 'agents/dev_api.ts'))).toBe(false)
    expect(existsSync(join(dest, '.claude/agents/joe-s-cs.md'))).toBe(true)
    expect(existsSync(join(dest, '.claude/agents/joe-s-dev-api.md'))).toBe(false)
    expect(existsSync(join(dest, 'README.md'))).toBe(false) // 範本自己的說明不複製
    expect(readFileSync(join(dest, `docs/spec/joe-s-prd.html`), 'utf8')).toContain('Joe&#39;s'.replace('&#39;', "'"))
    for (const f of walk(dest)) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\{\{(KEY|NAME|SCHEMA|KIT_VERSION|ONE_LINE|DECIDERS)\}\}/)
    const env = readFileSync(join(state, 'joe-s', 'env'), 'utf8')
    expect(env).toMatch(/^KIT_CRON_SECRET=[0-9a-f]{48}$/m)
    expect(env).toMatch(/OLLAMA_BASE_URL=/)
    expect(env).toMatch(/TELEGRAM_BOT_TOKEN/)
    expect(existsSync(join(dest, '.env'))).toBe(false)
    expect(readdirSync(r.schedule.dir)).toContain('INSTALL.txt')
    expect(readFileSync(join(dest, '.gitignore'), 'utf8')).toMatch(/worker\/schedule\//)
    expect(JSON.parse(readFileSync(join(state, 'hub-pending', 'joe-s.json'), 'utf8'))).toMatchObject({ key: 'joe-s', deciders: ['boss_a', 'boss_b'] })
    const roles = await loadRolesFromDir(join(dest, 'agents'))
    expect(roles.map((x) => x.id).sort()).toEqual([...r.roles].sort())
  })

  it('已有的專案 → 只新增、不覆蓋、原本的程式與 package.json 欄位不動、不 commit；再跑一次什麼都不加', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-join-'))
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'src/app.ts'), 'export const app = 1\n')
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'shop', version: '1.0.0', scripts: { test: 'jest' }, dependencies: { react: '18.3.1' } }, null, 2))
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs/路由表.md'), '# 我們自己的路由表\n')
    const o = { dir, name: '小店', key: 'shop', deciders: ['boss'], pack: 'ecommerce', notify: ['line'], ai: ['openai'], kitSpec: 'github:baconaiplayer/ai-team-kit#v0.6.0', stateDir: join(dir, '.state') }
    const r = initProject(o)
    expect(r.mode).toBe('join')
    expect(readFileSync(join(dir, 'src/app.ts'), 'utf8')).toBe('export const app = 1\n')
    expect(readFileSync(join(dir, 'docs/路由表.md'), 'utf8')).toBe('# 我們自己的路由表\n')
    expect(r.skipped).toContain('docs/路由表.md')
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    expect(pkg).toMatchObject({ name: 'shop', version: '1.0.0', scripts: { test: 'jest' }, dependencies: { react: '18.3.1', '@baconaiplayer/ai-team-kit': 'github:baconaiplayer/ai-team-kit#v0.6.0' } })
    expect(existsSync(join(dir, '.git'))).toBe(false)
    expect(initProject(o).created.filter((f) => !f.startsWith('package.json'))).toEqual([])
  })

  it('擋不合法的輸入；乾跑什麼都不建；--json 給 AI 助理看', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-inj-'))
    const base = { deciders: ['boss'], pack: 'general', notify: ['none'], ai: ['claude-cli'], stateDir: join(root, '.state'), kitSpec: 'file:/x' }
    expect(() => initProject({ ...base, dir: join(root, 'a'), name: '第一行\nAITEAM_DATABASE_URL=x' })).toThrow(/換行/)
    expect(() => initProject({ ...base, dir: join(root, 'b'), name: 'x {{KEY}}' })).toThrow(/\{\{/)
    expect(() => initProject({ ...base, dir: join(root, 'c'), name: 'ok', deciders: ["boss','x"] })).toThrow(/決定人/)
    expect(() => initProject({ ...base, dir: join(root, 'd'), name: 'ok', key: 'Bad Key' })).toThrow(/代號/)
    expect(() => initProject({ ...base, dir: join(root, 'e'), name: 'ok', pack: 'nope' })).toThrow(/行業包/)
    expect(() => initProject({ ...base, dir: join(root, 'f'), name: 'ok', databaseUrl: 'mysql://x' })).toThrow(/postgres/)
    expect(() => initProject({ ...base, dir: join(root, '中文'), name: '山海' })).toThrow(/猜不出來/)
    initProject({ ...base, dir: join(root, 'dry'), name: 'dry run', dry: true })
    expect(existsSync(join(root, 'dry'))).toBe(false)
    const lines: string[] = []
    expect(await initCommand([join(root, 'j'), '--name', 'Json Shop', '--deciders', 'boss', '--pack', 'content', '--yes', '--json', '--kit-spec', 'file:/x', '--state-dir', join(root, '.state')], root, (l) => lines.push(l), false)).toBe(0)
    const j = JSON.parse(lines.join('\n'))
    expect(j).toMatchObject({ ok: true, key: 'json-shop', pack: 'content' })
    expect(j.next.join('\n')).toMatch(/npm install/)
    void quiet
  })

  it('換變數照檔案種類跳脫', () => {
    expect(fillTemplate('a.ts', "name: '{{NAME}}' /* {{NAME}} */", { NAME: "a'b */ c" }, [])).toBe(`name: "a'b */ c" /* a'b * / c */`)
    expect(fillTemplate('a.html', '<h1>{{NAME}}</h1>', { NAME: '<script>' }, [])).toBe('<h1>&lt;script&gt;</h1>')
    expect(fillTemplate('a.ts', 'deciders: [{{DECIDERS}}]', {}, ['a', 'b'])).toBe('deciders: ["a", "b"]')
  })
})

describe('doctor／匯出匯入／辦公室接口', () => {
  it('doctor：開關少了、沒心跳、排程沒跑都紅燈（有付費金鑰只列出來、綠燈）；補齊後全綠', async () => {
    const { core, store, project, role, h } = await setup({}, { id: 'sre', title: '系統監測員', flagKey: 'agent_sre', tools: { backup: 'L3' } })
    const duty = CORE_DUTY_JOBS.filter((j) => j.key === 'backup')
    let r = await runDoctor({ store, project, roles: [role], env: { ANTHROPIC_API_KEY: 'x', OPENROUTER_API_KEY: 'y' }, duty })
    expect(r.ok).toBe(false)
    const red = r.checks.filter((c) => !c.ok).map((c) => c.name)
    expect(red).toEqual(expect.arrayContaining(['開關列都在', '地端工人有心跳', '排程都在跑']))
    expect(red).not.toContain('環境沒有付費 API 金鑰')
    const keyLine = r.checks.find((c) => c.name === 'AI 金鑰')!
    expect(keyLine).toMatchObject({ ok: true })
    expect(keyLine.detail).toMatch(/Anthropic、OpenRouter/)
    expect(keyLine.detail).not.toMatch(/\bx\b|\by\b/) // 只列名字、不印金鑰
    expect(cli.doctorText(r)).toMatch(/修法：跑一次 agents:sync/)
    await (await import('../packages/core')).syncRoles(store, [role], project)
    await h.setFlag('ai_local_dev', true)
    await store.setSetting('system', 'local_heartbeat', { at: new Date().toISOString() })
    await store.insertDutyRun({ job: 'backup', ok: true })
    r = await runDoctor({ store, project, roles: [role], env: {}, duty })
    expect(r.checks.filter((c) => !c.ok)).toEqual([])
    void core
  })
  it('doctor：專案設 aiPolicy.subscriptionOnly，環境有付費金鑰就紅燈；沒有金鑰綠燈', async () => {
    const { store, role } = await setup({}, { id: 'sre', title: '系統監測員', flagKey: 'agent_sre', tools: {} })
    const project = defineProject({ key: 'subonly', name: '只准訂閱', deciders: ['owner_a'], aiPolicy: { subscriptionOnly: true } })
    let r = await runDoctor({ store, project, roles: [role], env: { OPENAI_API_KEY: 'x' } })
    const line = r.checks.find((c) => c.name === '環境沒有付費 API 金鑰')!
    expect(line).toMatchObject({ ok: false })
    expect(line.detail).toMatch(/OPENAI_API_KEY/)
    expect(line.fix).toMatch(/subscriptionOnly/)
    r = await runDoctor({ store, project, roles: [role], env: {} })
    expect(r.checks.find((c) => c.name === '環境沒有付費 API 金鑰')).toMatchObject({ ok: true })
    expect(r.checks.find((c) => c.name === 'AI 金鑰')).toBeUndefined()
    expect(defineProject({ key: 'dflt', name: '預設', deciders: ['a'] }).aiPolicy).toEqual({ subscriptionOnly: false })
  })
  it('匯出不含個資與記憶；匯入只動已經有的員工', async () => {
    const { core, store } = await setup({}, { tools: { tidy: 'L3', ghost: 'L2' } })
    await store.setLevelOverride('ops', 'tidy', 'L2', 'test')
    await store.setSetting('kpi', 'target:task_on_time', { target: 90, stretch: 97 })
    await store.insertMemory({ agent_id: 'ops', kind: 'lesson', text: '這則記憶不能被匯出', tags: [] })
    const data = await exportTeam(core)
    expect(JSON.stringify(data)).not.toMatch(/記憶/)
    expect(data.overrides).toEqual([{ agent_id: 'ops', action: 'tidy', level: 'L2' }])
    const other = createAgentCore({ project: defineProject({ key: 'other', name: '另一間', deciders: ['x'] }), store: new MemoryStore() })
    other.defineRole(baseRole({ tools: { tidy: 'L3' } }))
    const r = await importTeam(other, { ...data, overrides: [...data.overrides, { agent_id: 'nobody', action: 'x', level: 'L3' }] }, 'test')
    expect(r).toMatchObject({ overrides: 1, kpi: 1, skipped: ['nobody.x'] })
    expect(await other.store.getLevelOverride('ops', 'tidy')).toBe('L2')
  })
  it('辦公室接口：員工、在做什麼（去個資）、等老闆的事', async () => {
    const { core } = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { tidy: 'L3', pay: 'L1', ...INBOX_TOOLS } })
    core.registerAction('tidy', { ownerType: null, run: async () => 1 })
    core.registerAction('pay', { ownerType: null, run: async () => 1 })
    await core.act('ops', 'tidy', {}, { summary: '回了 someone@example.com 的信' })
    await core.act('ops', 'pay', {})
    const snap = await officeSnapshot(core)
    expect(snap.roster[0]).toMatchObject({ id: 'ops', on: true })
    expect(snap.activity[0].summary).toBe('回了 [信箱] 的信')
    expect(snap.approvals).toHaveLength(1)
    expect(JSON.stringify(snap)).not.toMatch(/@example\.com/)
  })
})
