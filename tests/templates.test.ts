/**
 * 範本：共同規矩一定在（任何產業都接、只有錢和五種找老闆）、設計部照設計資源與做法、外掛預設打開。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ANY_INDUSTRY_RULE, CORE_RULES } from '../packages/core'

const read = (p: string) => readFileSync(p, 'utf8')

describe('範本', () => {
  it('CLAUDE.md 骨架帶共同規矩', () => {
    const s = read('templates/CLAUDE.md')
    expect(s).toMatch(/任何產業都接/)
    expect(s).toMatch(/不熟這個行業/)
    expect(s).toMatch(/只有錢和五種授權找老闆/)
  })
  it('職位說明書的共同規矩引用核心 CORE_RULES（含任何產業都接）', () => {
    expect(read('templates/agents/_common.ts')).toMatch(/CORE_RULES/)
    expect(CORE_RULES).toContain(ANY_INDUSTRY_RULE)
    for (const f of ['design_lead', 'ux_designer', 'visual_designer']) expect(read(`templates/agents/${f}.ts`)).toMatch(/\.\.\.COMMON_DUTIES/)
  })
  it('設計部：三個不同方向、不跟上一個專案重複、老闆選定才做；frontend-design 外掛預設打開', () => {
    const lead = read('templates/agents/design_lead.ts')
    expect(lead).toMatch(/至少三個明顯不同的設計方向/)
    expect(lead).toMatch(/不准跟上一個專案的方向重複/)
    expect(lead).toMatch(/老闆選定一個才做/)
    expect(read('templates/agents/ux_designer.ts')).toMatch(/shadcn\/ui/)
    expect(JSON.parse(read('templates/.claude/settings.json')).enabledPlugins['frontend-design@anthropic-plugin-directory']).toBe(true)
    expect(read('templates/docs/design/設計資源與做法.md')).toMatch(/Medusa/)
  })
})

import { readdirSync } from 'node:fs'
import { loadRolesFromDir, defineProject, createAgentCore, MemoryStore, CORE_RED_LINES } from '../packages/core'

describe('K3-4 範本：基本班底與選用角色', () => {
  it('基本班底 18 位與選用角色的職位說明書都合法、共同規矩都在、id 不重複、上級都存在', async () => {
    const base = await loadRolesFromDir('templates/agents')
    const ids = base.map((r) => r.id).sort()
    expect(ids).toEqual(['assistant', 'auditor', 'budget', 'compliance', 'coo', 'cto', 'design_lead', 'dev_api', 'dev_pm', 'dev_web', 'ops_pm', 'pm', 'qa_ops', 'qa_web', 'security', 'sre', 'ux_designer', 'visual_designer'])
    const optional = await loadRolesFromDir('templates/agents/optional')
    expect(optional.length).toBeGreaterThanOrEqual(8)
    const all = [...base, ...optional]
    for (const r of all) {
      expect(r.duties.join('\n'), r.id).toMatch(/任何產業都接/)
      expect(r.reportsTo === 'owner' || base.some((b) => b.id === r.reportsTo), `${r.id} 的上級 ${r.reportsTo}`).toBe(true)
      for (const t of Object.keys(r.tools)) expect(CORE_RED_LINES, `${r.id} 用了紅線 ${t}`).not.toContain(t)
    }
    expect(optional.every((r) => !r.enabledByDefault)).toBe(true)
    const core = createAgentCore({ project: defineProject({ key: 'demo', name: '示範', deciders: ['a'] }), store: new MemoryStore() })
    for (const r of all) core.defineRole(r)
  })
  it('.claude/agents 由職位說明書產生、沒有落後（npm run gen:agents）；只讀的角色沒有寫檔與 Bash', async () => {
    const { agentMarkdown, agentMarkdownFile, toolKindOf } = await import('../packages/core/cli/agentDocs')
    const roles = [...(await loadRolesFromDir('templates/agents')), ...(await loadRolesFromDir('templates/agents/optional'))]
    for (const r of roles) {
      const f = `templates/.claude/agents/${agentMarkdownFile(r.id)}`
      expect(readFileSync(f, 'utf8'), `${f} 落後了，跑 npm run gen:agents`).toBe(agentMarkdown(r))
      const tools = readFileSync(f, 'utf8').match(/^tools: (.+)$/m)?.[1] ?? ''
      if (toolKindOf(r.id) === 'readonly') expect(tools, r.id).not.toMatch(/Write|Edit|Bash/)
    }
    expect(readFileSync('templates/.claude/agents/{{KEY}}-cto.md', 'utf8')).not.toMatch(/請技術長補工具/)
    // 英文版（templates/i18n/en/）同一支產生器產
    const en = [...(await loadRolesFromDir('templates/i18n/en/agents')), ...(await loadRolesFromDir('templates/i18n/en/agents/optional'))]
    for (const r of en) {
      const f = `templates/i18n/en/.claude/agents/${agentMarkdownFile(r.id)}`
      expect(readFileSync(f, 'utf8'), `${f} 落後了，跑 npm run gen:agents`).toBe(agentMarkdown(r, 'en'))
    }
  })
  it('.claude/agents 每一支都有模組管的那一段、名字用 {{KEY}}', () => {
    const files = readdirSync('templates/.claude/agents')
    expect(files.length).toBe(26) // 基本班底 18＋選用 8
    for (const f of files) {
      const s = readFileSync(`templates/.claude/agents/${f}`, 'utf8')
      expect(f.startsWith('{{KEY}}-')).toBe(true)
      expect(s).toMatch(/<!-- ai-team-kit:begin -->[\s\S]*任何產業都接[\s\S]*<!-- ai-team-kit:end -->/)
    }
  })
})
