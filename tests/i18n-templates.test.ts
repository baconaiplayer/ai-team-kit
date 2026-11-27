/**
 * 英文範本：templates/i18n/en/ 跟中文範本一一對應（同 id、工具、等級、額度、開關），init --lang en 用英文那份。
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CORE_RED_LINES, CORE_RULES_EN, createAgentCore, defineProject, loadRolesFromDir, MemoryStore } from '../packages/core'
import { agentMarkdown, agentMarkdownFile, toolKindOf } from '../packages/core/cli/agentDocs'
import { initProject, templateSource } from '../packages/core/cli/init'
import { loadDecisions } from '../packages/core/memory/decisions'

const EN = 'templates/i18n/en'
const han = /[一-鿿]/
const walk = (dir: string, base = dir, out: string[] = []): string[] => {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (f.name === '.DS_Store' || f.name === 'Thumbs.db' || f.name === 'desktop.ini') continue // 作業系統自己產生的檔
    const p = join(dir, f.name)
    if (f.isDirectory()) walk(p, base, out)
    else out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out
}
const roots: string[] = []
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

describe('英文範本', () => {
  it('每個有文字的範本檔都有英文版，英文版沒有中文字', () => {
    const zh = walk('templates').filter((f) => !f.startsWith('i18n/') && f !== 'README.md' && f !== '.claude/settings.json')
    const en = walk(EN)
    for (const f of zh) expect(en, `缺英文版 ${f}`).toContain(f)
    for (const f of en) expect(readFileSync(join(EN, f), 'utf8'), f).not.toMatch(han)
    for (const f of readdirSync('decisions').filter((f) => f.endsWith('.md') && f !== 'README.md')) expect(existsSync(join(EN, 'decisions', f)), f).toBe(true)
  })

  it('英文職位說明書跟中文版同 id、上級、工具、額度、開關，只換文字；共同規矩用 CORE_RULES_EN', async () => {
    for (const sub of ['agents', 'agents/optional']) {
      const zh = await loadRolesFromDir(`templates/${sub}`)
      const en = await loadRolesFromDir(`${EN}/${sub}`)
      expect(en.map((r) => r.id)).toEqual(zh.map((r) => r.id))
      for (const [i, r] of en.entries()) {
        const z = zh[i]
        const pick = (x: typeof r) => ({ reportsTo: x.reportsTo, tools: x.tools, dailyCaps: x.dailyCaps, budgetMonth: x.budgetMonth, flagKey: x.flagKey, enabledByDefault: x.enabledByDefault, stage: x.stage, reads: x.reads })
        expect(pick(r), r.id).toEqual(pick(z))
        expect(r.duties.length, r.id).toBe(z.duties.length)
        for (const rule of CORE_RULES_EN) expect(r.duties, r.id).toContain(rule)
        for (const t of [r.title, r.department, ...r.duties, ...r.kpis, ...r.schedule]) expect(t, r.id).not.toMatch(han)
        for (const t of Object.keys(r.tools)) expect(CORE_RED_LINES).not.toContain(t)
      }
      const core = createAgentCore({ project: defineProject({ key: 'demo', name: 'Demo', deciders: ['a'], locale: 'en' }), store: new MemoryStore() })
      for (const r of en) core.defineRole(r)
    }
    expect(readFileSync(`${EN}/agents/_common.ts`, 'utf8')).toMatch(/CORE_RULES_EN/)
  })

  it('英文 .claude/agents 由英文職位說明書產生、沒有落後（npm run gen:agents）', async () => {
    const roles = [...(await loadRolesFromDir(`${EN}/agents`)), ...(await loadRolesFromDir(`${EN}/agents/optional`))]
    expect(readdirSync(`${EN}/.claude/agents`).length).toBe(roles.length)
    for (const r of roles) {
      const f = `${EN}/.claude/agents/${agentMarkdownFile(r.id)}`
      const s = readFileSync(f, 'utf8')
      expect(s, `${f} 落後了，跑 npm run gen:agents`).toBe(agentMarkdown(r, 'en'))
      expect(s).toMatch(/<!-- ai-team-kit:begin -->[\s\S]*Take on any industry[\s\S]*<!-- ai-team-kit:end -->/)
      expect(s).not.toMatch(han)
      if (toolKindOf(r.id) === 'readonly') expect(s.match(/^tools: (.+)$/m)?.[1]).not.toMatch(/Write|Edit|Bash/)
    }
    // 共同規矩不重複放進描述
    expect(agentMarkdown(roles.find((r) => r.id === 'coo')!, 'en')).toMatch(/^description: \{\{NAME\}\}'s COO \(Leadership\)\. Handles: lead the whole team/m)
    expect(readFileSync(`${EN}/.claude/agents/{{KEY}}-cto.md`, 'utf8')).not.toMatch(/request_tool the CTO for a tool/)
  })

  it('英文決定紀錄讀得懂（同 code）', () => {
    const zh = loadDecisions('decisions').decisions
    const { decisions: en, errors } = loadDecisions(`${EN}/decisions`)
    expect(errors).toEqual([])
    expect(en.map((d) => d.code).sort()).toEqual(zh.map((d) => d.code).sort())
    expect(en.find((d) => d.code === 'any-industry')?.rule).toMatch(/^Take on any industry/)
  })

  it('templateSource：en 有就用英文、沒有退回中文；zh-TW 一律中文', () => {
    expect(templateSource('CLAUDE.md', 'en')).toBe(resolve(EN, 'CLAUDE.md'))
    expect(templateSource('CLAUDE.md')).toBe(resolve('templates/CLAUDE.md'))
    expect(templateSource('.claude/settings.json', 'en')).toBe(resolve('templates/.claude/settings.json'))
    expect(templateSource('decisions/2026-11-12-any-industry.md', 'en')).toBe(resolve(EN, 'decisions/2026-11-12-any-industry.md'))
    expect(templateSource('decisions/2026-11-12-any-industry.md')).toBe(resolve('decisions/2026-11-12-any-industry.md'))
  })

  it('initProject locale en：英文 CLAUDE.md、英文員工、英文決定紀錄，loadRolesFromDir 讀得到；不複製 i18n/', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-en-'))
    roots.push(root)
    const dir = join(root, 'bakery')
    const r = initProject({ dir, name: 'Bakery', purpose: 'a neighborhood bakery', deciders: ['boss'], pack: 'services', notify: ['none'], ai: ['auto'], kitSpec: `file:${resolve('.')}`, stateDir: join(root, '.state'), locale: 'en' })
    expect(r.created.some((f) => f.startsWith('i18n/'))).toBe(false)
    expect(existsSync(join(dir, 'i18n'))).toBe(false)
    const claude = readFileSync(join(dir, 'CLAUDE.md'), 'utf8')
    expect(claude).toMatch(/^# CLAUDE\.md \(Bakery\)/)
    expect(claude).toMatch(/Take on any industry/)
    expect(claude).not.toMatch(han)
    expect(readFileSync(join(dir, 'aiteam.config.ts'), 'utf8')).toMatch(/locale: 'en'/)
    expect(readFileSync(join(dir, 'docs/spec/bakery-prd.html'), 'utf8')).toMatch(/<html lang="en">[\s\S]*Bakery Product Requirements/)
    expect(readFileSync(join(dir, '.claude/agents/bakery-cs.md'), 'utf8')).toMatch(/You are the Customer Support \(Customer Service\) of the Bakery AI team/)
    expect(readFileSync(join(dir, 'decisions/2026-11-12-check-output.md'), 'utf8')).toMatch(/check it against reality/)
    expect(readFileSync(join(dir, 'agents/_common.ts'), 'utf8')).toMatch(/CORE_RULES_EN/)
    // 專案裡的職位說明書引用套件名稱：接一個 node_modules 連到模組本身（等於 npm install 之後）
    mkdirSync(join(dir, 'node_modules', '@baconaiplayer'), { recursive: true })
    symlinkSync(resolve('.'), join(dir, 'node_modules', '@baconaiplayer', 'ai-team-kit'), 'junction')
    const roles = await loadRolesFromDir(join(dir, 'agents'))
    expect(roles.map((x) => x.id).sort()).toEqual([...r.roles].sort())
    expect(roles.find((x) => x.id === 'coo')?.title).toBe('COO')
    expect(roles.find((x) => x.id === 'cs')?.enabledByDefault).toBe(true)
    for (const x of roles) expect(x.duties).toContain(CORE_RULES_EN[1])
  })

  it('initProject 不給 locale：還是中文範本', () => {
    const root = mkdtempSync(join(tmpdir(), 'kit-zh-'))
    roots.push(root)
    const dir = join(root, 'shop')
    initProject({ dir, name: 'Shop', deciders: ['boss'], pack: 'general', notify: ['none'], ai: ['auto'], kitSpec: `file:${resolve('.')}`, stateDir: join(root, '.state'), dry: false })
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toMatch(/任何產業都接/)
    expect(readFileSync(join(dir, 'agents/coo.ts'), 'utf8')).toMatch(/營運長/)
    expect(existsSync(join(dir, 'i18n'))).toBe(false)
  })
})
