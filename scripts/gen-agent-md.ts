/** 職位說明書 → templates/.claude/agents/*.md 與英文版 templates/i18n/en/.claude/agents/*.md（基本班底＋選用角色）。npm run gen:agents；測試會檢查有沒有跟上 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadRolesFromDir } from '../packages/core/agentCore/agentsSync'
import { agentMarkdown, agentMarkdownFile } from '../packages/core/cli/agentDocs'
import type { Locale } from '../packages/core/i18n'

let n = 0
for (const [base, locale] of [['templates', 'zh-TW'], ['templates/i18n/en', 'en']] as [string, Locale][]) {
  const out = `${base}/.claude/agents`
  const roles = [...(await loadRolesFromDir(`${base}/agents`)), ...(await loadRolesFromDir(`${base}/agents/optional`))]
  mkdirSync(out, { recursive: true })
  for (const f of readdirSync(out)) if (f.endsWith('.md')) rmSync(join(out, f))
  for (const r of roles) writeFileSync(join(out, agentMarkdownFile(r.id)), agentMarkdown(r, locale))
  n += roles.length
}
console.log(`產了 ${n} 支`)
