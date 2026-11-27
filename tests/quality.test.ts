/**
 * K3-6：交叉審查與自動修正、每週整理記憶、升級時不碰團隊狀態。
 * AI 一律是假的 runner。記憶體版與 Postgres 版跑同一份。
 */
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createInbox, createOutputChecker, createTeamMemory, INBOX_CAPS, INBOX_TOOLS, registerInboxActions, registerPmTeam, registerQuality, createCadence, pm as P, quality as Q, cli, type AgentRole } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore, type Harness } from './helpers/harness'
import { baseRole, setup } from './helpers/setup'

const NOW = Date.parse('2026-11-12T02:00:00Z')
const TZ = 'Asia/Taipei'
const cadence = createCadence({ anchor: '2026-12-03', days: 14, releaseHour: 4, timezone: TZ })
const role = (id: string, tools: AgentRole['tools'], reportsTo = 'coo') => ({ ...baseRole({ id, title: id, flagKey: `agent_${id}`, tools: { ...INBOX_TOOLS, ...tools }, dailyCaps: { ...INBOX_CAPS } }), reportsTo })

function plan(period: string, bad: boolean) {
  return JSON.stringify({
    theme: bad ? `主題 ${period} 假功能` : `主題 ${period}`,
    goals: ['讓新客第一週回來'],
    items: [{ title: `首頁改版 ${period}`, why: '新客看不懂', owner: '前台', size: 'M', detail: '首頁第一屏改成三步驟說明', expected: '首頁跳出率降一成' }],
    ideas: [{ title: `點子 ${period}`, why: '同業都有', expected: '多一成回訪' }],
    prd_updates: ['功能'],
  })
}

async function team(h: Harness, o: { fixPlan?: boolean } = {}) {
  let clock = NOW
  const base = await setup({ currency: 'TWD' }, {}, { harness: h, now: () => new Date(clock) })
  const { core } = base
  core.defineRole(role('pm', P.PM_TOOLS.pm))
  core.defineRole(role('dev_pm', P.PM_TOOLS.dev_pm, 'pm'))
  core.defineRole(role('ops_pm', P.PM_TOOLS.ops_pm, 'pm'))
  core.defineRole(role('auditor', {}))
  core.defineRole(role('marketer', {}, 'cmo'))
  core.defineRole(role('cmo', {}))
  core.defineRole(role('cto', {}))
  core.defineRole(role('coo', {}))
  const ids = ['pm', 'dev_pm', 'ops_pm', 'auditor', 'marketer', 'cmo', 'cto', 'coo']
  await h.ensureRoleRows(ids)
  for (const id of ids) await h.setFlag(`agent_${id}`, true)
  const prompts: string[] = []
  const runner: AiRunner = async (req) => {
    prompts.push(req.user + '\n' + req.system)
    const period = req.system.match(/要寫 (\S+)（/)?.[1] ?? 'x'
    const fixed = o.fixPlan !== false && /假功能/.test(req.user + req.system)
    return { text: plan(period, !fixed) }
  }
  const inbox = createInbox({ core, runner, now: () => new Date(clock) })
  registerInboxActions(core, inbox)
  registerPmTeam({ inbox, runner, cadence, prdPath: 'templates/docs/spec/prd.html', existing: { dev: 'templates/docs/pm/dev-existing.md' }, opsAssignees: ['marketer'], buildStart: '2026-11-28', now: () => new Date(clock) })
  const checker = createOutputChecker()
  checker.register('facts', async (x) => (x.text.includes('假功能') ? ['寫了還沒上線的假功能'] : []))
  return { ...base, inbox, checker, prompts, tick: (ms: number) => { clock += ms } }
}

describe('K3-6 純函式', () => {
  it('24 小時最多 2 次', () => {
    const t0 = NOW
    expect(Q.triesLeft([], t0)).toBe(2)
    const s1 = Q.addTry([], t0), s2 = Q.addTry(s1, t0 + 1000)
    expect(Q.triesLeft(s2, t0 + 2000)).toBe(0)
    expect(Q.triesLeft(s2, t0 + Q.FIX_WINDOW_MS + 2000)).toBe(2)
  })
})

forEachStore((make) => {
  describe('交叉審查', () => {
    it('上級審 PM 計畫：有問題派 pm_adjust，那位 PM 照意見重寫、重查過了結案', async () => {
      const t = await team(await make())
      await t.store.setSetting('dev_pm', 'plan:v2026.12.17', { ...(JSON.parse(plan('v2026.12.17', true)) as object), line: 'dev', period: 'v2026.12.17', date: '2026-12-17', level: 'full', rules: P.PM_PLAN_RULES, data_summary: '' })
      const q = registerQuality({ inbox: t.inbox, checker: t.checker })
      const r = await q.reviewPmPlans()
      expect(r.opened).toHaveLength(1)
      expect((await q.reviewPmPlans()).opened).toEqual([]) // 同一件同一天一張
      const [adj] = await t.store.listTasks({ type: 'pm_adjust' })
      expect(adj.assignee).toBe('dev_pm')
      expect(adj.created_by).toBe('pm')
      await t.inbox.runInbox({ taskIds: [adj.id] })
      const done = await t.store.getTask(adj.id)
      expect(done?.status).toBe('done')
      expect(JSON.stringify((await t.store.getSetting('dev_pm', 'plan:v2026.12.17'))?.value)).not.toContain('假功能')
      expect(t.prompts.some((p) => p.includes('寫了還沒上線的假功能'))).toBe(true)
    })

    it('資深產品經理的每日任務順便跑交叉審查（review_output）', async () => {
      const t = await team(await make())
      await t.store.setSetting('dev_pm', 'plan:v2026.12.17', { ...(JSON.parse(plan('v2026.12.17', true)) as object), line: 'dev', period: 'v2026.12.17', date: '2026-12-17', level: 'full', rules: P.PM_PLAN_RULES, data_summary: '' })
      registerQuality({ inbox: t.inbox, checker: t.checker })
      const { id } = await t.core.createTask({ createdBy: 'coo', assignee: 'pm', type: 'pm_daily_followup', title: '每日' })
      await t.inbox.runInbox({ taskIds: [id] })
      const adj = (await t.store.listTasks({ type: 'pm_adjust' })).filter((x) => (x.payload as { quality?: unknown } | null)?.quality)
      expect(adj).toHaveLength(1)
      expect((adj[0].payload as { quality: { problems: string[] } }).quality.problems).toContain('寫了還沒上線的假功能')
    })

    it('內部稽核每週整理所有員工的記憶（tidy_memory），通用的寫成教訓檔', async () => {
      const t = await team(await make())
      const mem = createTeamMemory({ store: t.store, projectKey: 'demo' })
      const written: string[] = []
      registerQuality({ inbox: t.inbox, checker: t.checker, memory: mem, writeLesson: (f) => { written.push(f) } })
      t.core.defineRole({ ...t.core.getRole('auditor')!, tools: { ...t.core.getRole('auditor')!.tools, tidy_memory: 'L3', audit_content: 'L3' } })
      await t.store.insertMemory({ agent_id: 'cmo', kind: 'lesson', text: '活動文案先給設計主管看過再發出去', tags: [], weight: 1, scope: 'generic' })
      const r = await t.core.act('auditor', 'tidy_memory', {})
      expect(r.status).toBe('done')
      expect(written).toHaveLength(1)
      expect((await t.core.act('auditor', 'audit_content', {})).status).toBe('done')
    })

    it('稽核抽查公開內容：派 content_fix；24 小時試 2 次還沒過就交上級', async () => {
      const t = await team(await make())
      let text = '新功能 假功能 上線了'
      let fixes = 0
      const q = registerQuality({
        inbox: t.inbox, checker: t.checker,
        sources: [async () => [{ owner: 'marketer', kind: 'announcement', texts: [text], target: { target: 'announcement', key: 'a1' }, label: '公告 a1' }]],
        fixers: { announcement: { fix: async () => { fixes++; return { kind: 'done', summary: '改了' } }, recheck: async () => ({ texts: [text], kind: 'announcement', owner: 'marketer' }) } },
      })
      const r = await q.auditPublicContent()
      expect(r.checked).toBe(1)
      const [fix] = await t.store.listTasks({ type: 'content_fix' })
      expect(fix.assignee).toBe('marketer')
      expect(fix.created_by).toBe('auditor')
      await t.inbox.runInbox({ taskIds: [fix.id] })
      expect((await t.store.getTask(fix.id))?.status).toBe('todo')
      await t.inbox.runInbox({ taskIds: [fix.id] })
      expect((await t.store.getTask(fix.id))?.status).toBe('todo')
      expect(fixes).toBe(2)
      await t.inbox.runInbox({ taskIds: [fix.id] })
      expect(fixes).toBe(2) // 第三次不再自動改
      expect((await t.store.getTask(fix.id))?.status).toBe('done')
      const esc = await t.store.listTasks({ type: 'quality_escalation' })
      expect(esc.map((e) => e.assignee)).toEqual(['cmo'])
      // 改好的那種：重查過了就結案
      text = '新功能上線了'
      t.tick(Q.FIX_WINDOW_MS + 1000)
      const r2 = await q.auditPublicContent()
      expect(r2.opened).toEqual([])
    })
    it('修之前先重查：別人已經改好就直接結案、不花一次重試；沒有重寫動作又缺改字工具的，先請技術長補', async () => {
      const t = await team(await make())
      let fixes = 0
      registerQuality({
        inbox: t.inbox, checker: t.checker, textEditTools: { event: 'update_event_text' },
        fixers: { announcement: { fix: async () => { fixes++; return { kind: 'done', summary: '改了' } }, recheck: async () => ({ texts: ['新功能上線了'], kind: 'announcement', owner: 'marketer' }) } },
      })
      const a = await t.core.createTask({ createdBy: 'auditor', assignee: 'marketer', type: 'content_fix', title: '改公告', payload: { quality: { target: 'announcement', key: 'a1', problems: ['假功能'] } } })
      await t.inbox.runInbox({ taskIds: [a.id] })
      expect(fixes).toBe(0)
      expect((await t.store.getTask(a.id))?.status).toBe('done')
      expect((await t.store.getSetting('auditor', 'quality_fix:announcement:a1'))).toBeNull()
      const e = await t.core.createTask({ createdBy: 'auditor', assignee: 'marketer', type: 'content_fix', title: '改活動頁', payload: { quality: { target: 'event', key: 'e1', problems: ['寫了還沒上線的假功能'] } } })
      await t.inbox.runInbox({ taskIds: [e.id] })
      const build = await t.store.listTasks({ type: 'build_tool' })
      expect(build.map((b) => [b.assignee, (b.payload as { tool?: string }).tool])).toEqual([['cto', 'update_event_text']])
    })

    it('checkWithRetry：沒過帶「退回：…」重寫一次；擋了記在員工名下（同一小時併一列）', async () => {
      const t = await team(await make())
      const notes: string[] = []
      const ok = await Q.checkWithRetry({ core: t.core, checker: t.checker, agentId: 'marketer', kind: 'post', value: '假功能 上線', textsOf: (v) => [v], regenerate: async (note) => { notes.push(note); return '新功能上線' } })
      expect(ok).toMatchObject({ ok: true, value: '新功能上線', retried: true })
      expect(notes[0]).toMatch(/^退回：1\. 寫了還沒上線的假功能/)
      const bad = await Q.checkWithRetry({ core: t.core, checker: t.checker, agentId: 'marketer', kind: 'post', value: '假功能', textsOf: (v) => [v], regenerate: async () => '還是假功能' })
      expect(bad).toMatchObject({ ok: false, retried: true })
      const acts = (await t.store.listActions({ agentId: 'marketer', action: 'quality_block' }))
      expect(acts).toHaveLength(1)
      expect(acts[0].summary).toMatch(/退回重寫 1 次、擋下沒發 1 次/)
    })
  })

  describe('每週整理記憶', () => {
    it('很像的合併、超過上限的封存、通用的整理成教訓檔', async () => {
      const t = await team(await make())
      const mem = createTeamMemory({ store: t.store, projectKey: 'demo' })
      await t.store.insertMemory({ agent_id: 'ops_pm', kind: 'lesson', text: '週報一律週一中午前交給上級看過', tags: ['週報'], weight: 2 })
      await t.store.insertMemory({ agent_id: 'ops_pm', kind: 'lesson', text: '週報一律週一中午前交給上級看', tags: ['報告'], weight: 1 })
      await t.store.insertMemory({ agent_id: 'ops_pm', kind: 'lesson', text: '活動文案先給設計主管看過再發', tags: [], weight: 1, scope: 'generic' })
      await t.store.insertMemory({ agent_id: 'ops_pm', kind: 'fact', text: '這個專案的客服時間是平日白天', tags: [], weight: 0.5 })
      const r = await mem.tidy('ops_pm', { cap: 2 })
      expect(r.merged).toBe(1)
      expect(r.archived).toBe(1)
      const alive = (await t.store.listMemories('ops_pm')).filter((m) => !m.archived_at)
      expect(alive).toHaveLength(2)
      expect(alive.find((m) => m.text.startsWith('週報'))?.tags).toEqual(expect.arrayContaining(['週報', '報告']))
      expect(r.lessons).toHaveLength(1)
      expect(r.lessons[0].content).toMatch(/project: demo/)
      expect(r.lessons[0].content).toMatch(/scope: generic/)
    })
  })
})

describe('升級時不碰團隊狀態', () => {
  const manifest = JSON.parse(readFileSync('ai-team-kit.manifest.json', 'utf8')) as cli.Manifest
  const block = (s: string) => `<!-- ai-team-kit:begin -->\n${s}\n<!-- ai-team-kit:end -->`
  function project() {
    const dir = mkdtempSync(join(tmpdir(), 'kit-up-'))
    mkdirSync(join(dir, '.claude/agents'), { recursive: true })
    mkdirSync(join(dir, 'migrations/aiteam'), { recursive: true })
    mkdirSync(join(dir, 'agents'), { recursive: true })
    writeFileSync(join(dir, '.claude/agents/demo-pm.md'), `# 專案自己的開頭\n${block('舊規範')}\n專案自己的結尾\n`)
    writeFileSync(join(dir, 'migrations/aiteam/0001.sql'), 'select 1;')
    writeFileSync(join(dir, 'agents/pm.ts'), '專案調過的角色')
    return dir
  }
  const files = { '.claude/agents/demo-pm.md': `# 範本\n${block('新規範')}\n`, 'migrations/aiteam/0001.sql': 'select 1;', 'migrations/aiteam/0002.sql': 'select 2;', 'agents/pm.ts': '新範本角色' }

  it('只換模組管的檔與區塊；專案狀態一律不動；寫 lock', () => {
    const dir = project()
    const p = cli.upgradePlan({ projectDir: dir, manifest, files, lock: {} })
    expect(p.blocked).toEqual([])
    expect(p.untouched).toContain('agents/pm.ts')
    expect(p.write.map((w) => w.path).sort()).toEqual(['.claude/agents/demo-pm.md', 'migrations/aiteam/0002.sql'])
    const r = cli.applyUpgrade({ projectDir: dir, manifest, plan: p, lock: {} })
    if (!('written' in r)) throw new Error('被擋了')
    const md = readFileSync(join(dir, '.claude/agents/demo-pm.md'), 'utf8')
    expect(md).toContain('專案自己的開頭')
    expect(md).toContain('專案自己的結尾')
    expect(md).toContain('新規範')
    expect(readFileSync(join(dir, 'agents/pm.ts'), 'utf8')).toBe('專案調過的角色')
    expect(JSON.parse(readFileSync(join(dir, '.ai-team-kit/lock.json'), 'utf8')).managed['.claude/agents/demo-pm.md']).toBeTruthy()
  })

  it('專案改過模組管的那段：停下、一個都不寫', () => {
    const dir = project()
    const p1 = cli.upgradePlan({ projectDir: dir, manifest, files, lock: {} })
    const r1 = cli.applyUpgrade({ projectDir: dir, manifest, plan: p1, lock: {} })
    if (!('written' in r1)) throw new Error()
    const path = join(dir, '.claude/agents/demo-pm.md')
    writeFileSync(path, readFileSync(path, 'utf8').replace('新規範', '專案偷改'))
    const p2 = cli.upgradePlan({ projectDir: dir, manifest, files: { ...files, 'migrations/aiteam/0003.sql': 'select 3;', '.claude/agents/demo-pm.md': `x\n${block('更新規範')}\n` }, lock: r1.lock })
    expect(p2.blocked.map((b) => b.path)).toEqual(['.claude/agents/demo-pm.md'])
    const r2 = cli.applyUpgrade({ projectDir: dir, manifest, plan: p2, lock: r1.lock })
    expect('blocked' in r2).toBe(true)
    expect(() => readFileSync(join(dir, 'migrations/aiteam/0003.sql'))).toThrow()
  })
})
