/**
 * K2-6：ci-report（紅燈開 ci_fix 給技術長、轉綠自動結案）、change-risk.sh、should-build.sh。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ciConclusion, createCiReporter, createInbox, handleCiReport, INBOX_CAPS, INBOX_TOOLS, registerInboxActions } from '../packages/core'
import { forEachStore } from './helpers/harness'
import { baseRole, setup } from './helpers/setup'

forEachStore((make) => {
  describe('ci-report', () => {
    it('紅燈：測試員那張結案、開一張 ci_fix 給技術長（同分支併一張）→ 收件匣排本機開發修 → 轉綠自動結案', async () => {
      const h = await make()
      const { core, store } = await setup({}, {}, { harness: h })
      core.defineRole(baseRole({ id: 'qa_ops', title: '後台測試員', flagKey: 'agent_qa_ops', tools: { qa_test: 'L3', ...INBOX_TOOLS }, dailyCaps: { ...INBOX_CAPS } }))
      core.defineRole(baseRole({ id: 'cto', title: '技術長', flagKey: 'agent_cto', tools: { dev_change: 'L3', ...INBOX_TOOLS }, dailyCaps: { ...INBOX_CAPS } }))
      await h.ensureRoleRows(['qa_ops', 'cto'])
      await h.setFlag('agent_qa_ops', true)
      await h.setFlag('agent_cto', true)
      await h.setFlag('ai_local_dev', true)
      const ci = createCiReporter({ core })
      const inbox = createInbox({ core })
      registerInboxActions(core, inbox)

      const SECRET = 's3cret'
      const send = (body: Record<string, unknown>) => handleCiReport({ headers: { 'x-cron-secret': SECRET }, body }, { reporter: ci, secret: SECRET })
      expect((await handleCiReport({ headers: {}, body: {} }, { reporter: ci, secret: SECRET })).status).toBe(401)
      await send({ phase: 'start', run_id: 1, branch: 'dev', sha: 'aaaaaaa1', event: 'push', commit_title: '改東西\n細節' })
      const run1 = await store.getCiRun(1)
      expect(run1).toMatchObject({ status: 'running', commit_title: '改東西' })
      const fin = await send({ phase: 'finish', run_id: 1, branch: 'dev', sha: 'aaaaaaa1', event: 'push', results: { unit: 'failure', e2e: 'success' }, failed_tests: ['登入測試'] })
      expect(fin.body).toMatchObject({ status: 'failed' })
      const fix = (await store.listTasks({ type: 'ci_fix' }))[0]
      expect(fix).toMatchObject({ assignee: 'cto', status: 'todo', title: '修測試：dev 1 項失敗' })
      expect((await store.getTask(run1!.qa_task_id!))?.status).toBe('done')
      // 收件匣：ci_fix 排進本機開發
      expect((await inbox.runInbox())[0]).toMatchObject({ type: 'ci_fix', outcome: 'waiting_dev' })
      expect(await store.getTask(fix.id)).toMatchObject({ status: 'doing', blocked_on: 'dev' })
      // 又紅一次：併進同一張
      await send({ phase: 'finish', run_id: 2, branch: 'dev', sha: 'bbbbbbb2', event: 'push', results: { unit: 'failure' } })
      const fixes = await store.listTasks({ type: 'ci_fix' })
      expect(fixes).toHaveLength(1)
      expect((fixes[0].payload as { failed_tests: string[] }).failed_tests).toEqual(['unit（沒抓到明細，看 CI 記錄）'])
      // 正式分支紅燈另開一張、緊急
      await send({ phase: 'finish', run_id: 3, branch: 'main', sha: 'ccccccc3', event: 'schedule', results: { unit: 'failure' } })
      expect((await store.listTasks({ type: 'ci_fix', payloadContains: { branch: 'main' } }))[0].priority).toBe('urgent')
      expect(await ci.lastNightlyProblem()).toMatch(/1 項失敗/)
      // 轉綠：dev 那張結案（就算在本機開發佇列裡）
      await send({ phase: 'finish', run_id: 4, branch: 'dev', sha: 'ddddddd4', event: 'push', results: { unit: 'success' } })
      expect(await store.getTask(fix.id)).toMatchObject({ status: 'done', blocked_on: null })
      expect(((await store.getTask(fix.id))?.result as { summary: string }).summary).toBe('dev 測試轉綠，結案')
      // 記在員工名下
      const acts = await h.actions()
      expect(acts.some((a) => a.agent_id === 'qa_ops' && a.summary?.includes('1 項失敗'))).toBe(true)
      expect(acts.some((a) => a.agent_id === 'cto' && a.summary === 'dev 測試轉綠，結案')).toBe(true)
    })

    it('沒跑完、認不得、空的結果都不算過；比紅燈舊的綠燈不結案', async () => {
      const h = await make()
      const { core, store } = await setup({}, {}, { harness: h })
      core.defineRole(baseRole({ id: 'cto', title: '技術長', flagKey: 'agent_cto', tools: { dev_change: 'L3', ...INBOX_TOOLS }, dailyCaps: { ...INBOX_CAPS } }))
      await h.ensureRoleRows(['cto'])
      await h.setFlag('agent_cto', true)
      const ci = createCiReporter({ core })
      const fin = (run_id: number, results: Record<string, string>) => ci.ciFinish({ run_id, branch: 'dev', sha: `sha${run_id}`, event: 'push', results })
      expect((await fin(10, { unit: 'timed_out' })).status).toBe('failed')
      expect((await fin(11, {})).status).toBe('failed')
      expect((await fin(12, { unit: 'skipped' })).status).toBe('failed')
      expect((await fin(13, { unit: 'success', e2e: 'startup_failure' })).status).toBe('failed')
      const fix = (await store.listTasks({ type: 'ci_fix' }))[0]
      expect((fix.payload as { failed_tests: string[] }).failed_tests).toEqual(['e2e：startup_failure（不是成功，當失敗處理）'])
      expect((await fin(9, { unit: 'success' })).status).toBe('passed') // 舊的 run 晚到
      expect((await store.getTask(fix.id))?.status).not.toBe('done')
      expect((await fin(14, { unit: 'success', lint: 'skipped' })).status).toBe('passed')
      expect((await store.getTask(fix.id))?.status).toBe('done')
    })
  })

  describe('ciConclusion', () => {
    it('至少一項 success、其他 success／skipped 才算過', () => {
      expect(ciConclusion({ a: 'success' })).toBe('passed')
      expect(ciConclusion({ a: 'success', b: 'cancelled' })).toBe('cancelled')
      expect(ciConclusion({ a: 'failure', b: 'cancelled' })).toBe('failed')
      expect(ciConclusion({ a: 'neutral' })).toBe('failed')
    })
  })
})

const RISK = resolve('scripts/change-risk.sh')
const BUILD = resolve('scripts/should-build.sh')

function risk(files: string[], env: Record<string, string> = {}) {
  const r = spawnSync('bash', [RISK, '--stdin'], { input: files.join('\n'), env: { ...process.env, ...env } })
  return { code: r.status, out: r.stdout.toString() }
}

describe('change-risk.sh', () => {
  it('畫面、文件、測試＝low；資料庫、部署、權限、金流、訂單、判不出來＝high', () => {
    expect(risk(['docs/a.md', 'src/components/Button.tsx', 'tests/a.test.ts', 'public/logo.png'])).toMatchObject({ code: 0 })
    for (const f of ['migrations/0002_x.sql', 'package.json', '.github/workflows/test.yml', 'src/auth/login.ts', 'src/lib/payment.ts', 'app/api/orders/route.ts', 'src/lib/random.ts', '.env.local']) {
      const r = risk(['docs/a.md', f])
      expect(r.code, f).toBe(1)
      expect(r.out.split('\n')[0]).toBe('high')
      expect(r.out.split('\n')[1]).toContain(f)
    }
    expect(risk([]).out).toMatch(/沒有改動/)
  })
  it('專案規則檔先看（可以把某些路徑標 low 或 high）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-risk-'))
    const rules = join(dir, 'rules')
    writeFileSync(rules, '# 專案規則\nlow\tsrc/game/data/*\t遊戲數值\nhigh\tsrc/components/checkout*\t結帳畫面\n')
    expect(risk(['src/game/data/items.json'], { CHANGE_RISK_RULES: rules })).toMatchObject({ code: 0 })
    expect(risk(['src/components/checkoutbutton.tsx'], { CHANGE_RISK_RULES: rules }).code).toBe(1)
  })
  it('專案規則改不掉核心的高風險；改規則檔本身一律高風險', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-risk-'))
    const rules = join(dir, 'rules')
    writeFileSync(rules, 'low\t*\t全部都低風險（想偷渡）\n')
    for (const f of ['migrations/0009_x.sql', 'src/lib/payment.ts', 'src/auth/login.ts', 'change-risk.rules', '.github/workflows/x.yml']) {
      expect(risk([f], { CHANGE_RISK_RULES: rules }).code, f).toBe(1)
    }
    expect(risk(['src/lib/random.ts'], { CHANGE_RISK_RULES: rules }).code).toBe(0) // 核心判不出來的，專案可以標
  })
  it('git 範圍模式：專案規則讀範圍起點那個 commit 的，不讀工作目錄（AI 改了也沒用）', () => {
    const repo = mkdtempSync(join(tmpdir(), 'kit-rr-'))
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo }).toString().trim()
    g('init', '-q', '-b', 'main'); g('config', 'user.email', 'k@example.test'); g('config', 'user.name', 'k')
    writeFileSync(join(repo, 'change-risk.rules'), 'high\tsrc/game/*\t遊戲\n')
    writeFileSync(join(repo, 'a.md'), 'x'); g('add', '.'); g('commit', '-q', '-m', 'base')
    const base = g('rev-parse', 'HEAD')
    mkdirSync(join(repo, 'src/game'), { recursive: true })
    writeFileSync(join(repo, 'src/game/x.ts'), 'x'); g('add', 'src'); g('commit', '-q', '-m', 'game')
    writeFileSync(join(repo, 'change-risk.rules'), 'low\tsrc/game/*\t偷改\n') // 沒 commit 的偷改
    const r = spawnSync('bash', [RISK, `${base}..HEAD`], { cwd: repo })
    expect(r.status).toBe(1)
    expect(r.stdout.toString()).toMatch(/遊戲/)
  })
  it('git 範圍不存在：回 2、當高風險', () => {
    const r = spawnSync('bash', [RISK, 'nope..nope2'], { cwd: mkdtempSync(join(tmpdir(), 'kit-r-')) })
    expect(r.status).toBe(2)
    expect(r.stdout.toString().split('\n')[0]).toBe('high')
  })
})

describe('should-build.sh', () => {
  const repo = mkdtempSync(join(tmpdir(), 'kit-sb-'))
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo }).toString().trim()
  g('init', '-q', '-b', 'main')
  g('config', 'user.email', 'kit@example.test')
  g('config', 'user.name', 'kit')
  mkdirSync(join(repo, 'web/src'), { recursive: true })
  mkdirSync(join(repo, 'scripts'), { recursive: true })
  writeFileSync(join(repo, 'web/src/a.ts'), 'a')
  execFileSync('cp', [BUILD, join(repo, 'scripts/should-build.sh')])
  g('add', '.')
  g('commit', '-q', '-m', 'init')
  const base = g('rev-parse', 'HEAD')
  const commit = (file: string, msg: string) => {
    writeFileSync(join(repo, file), String(Math.random()))
    g('add', '.')
    g('commit', '-q', '-m', msg)
    return g('rev-parse', 'HEAD')
  }
  const sb = (prev: string, sha: string, branch: string, env: Record<string, string> = {}) =>
    spawnSync('bash', [join(repo, 'scripts/should-build.sh'), 'web', prev, sha, branch], { env: { ...process.env, SB_REF: sha, ...env } }).status

  it('同一個 commit 重新部署：打包', () => {
    expect(sb(base, base, 'main')).toBe(1)
  })
  it('dev 推版預設不打包，訊息帶 [stg] 才打包', () => {
    const s1 = commit('web/src/a.ts', '改程式')
    expect(sb(base, s1, 'dev')).toBe(0)
    const s2 = commit('web/src/a.ts', '改程式 [stg]')
    expect(sb(s1, s2, 'dev')).toBe(1)
  })
  it('正式：資料夾沒變或只改文件不打包；改程式、改必打包的檔才打包', () => {
    const s3 = commit('web/README.md', '只改文件')
    const prev = g('rev-parse', 'HEAD~1')
    expect(sb(prev, s3, 'main')).toBe(0)
    const s4 = commit('web/src/a.ts', '改程式')
    expect(sb(s3, s4, 'main')).toBe(1)
    writeFileSync(join(repo, 'web/vercel.json'), '{}')
    g('add', '.')
    g('commit', '-q', '-m', '設定')
    const s5 = g('rev-parse', 'HEAD')
    expect(sb(s4, s5, 'main', { SB_IGNORE: 'db/migrations scripts *.md vercel.json' })).toBe(1)
  })
})
