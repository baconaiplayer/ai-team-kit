/** 職位說明書 → templates/.claude/agents/*.md（基本班底＋選用角色）。npm run gen:agents；測試會檢查有沒有跟上 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadRolesFromDir } from '../packages/core/agentCore/agentsSync'
import { agentMarkdown, agentMarkdownFile } from '../packages/core/cli/agentDocs'

const out = 'templates/.claude/agents'
const roles = [...(await loadRolesFromDir('templates/agents')), ...(await loadRolesFromDir('templates/agents/optional'))]
mkdirSync(out, { recursive: true })
for (const f of readdirSync(out)) if (f.endsWith('.md')) rmSync(join(out, f))
for (const r of roles) writeFileSync(join(out, agentMarkdownFile(r.id)), agentMarkdown(r))
console.log(`產了 ${roles.length} 支`)
