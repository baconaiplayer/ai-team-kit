/**
 * 職位說明書（agents/*.ts）→ Claude Code 子代理檔（.claude/agents/<代號>-<id>.md）。
 * 以前 18 支 .md 是手寫的，跟職位說明書會越來越對不上；現在一律由這裡產（templates 那份是 `npm run gen:agents` 產的，測試會比對）。
 *
 * - description 寫「這個角色做什麼、什麼時候找他」（Claude 靠它決定要不要派），不是「誰派他」
 * - tools 照角色給最小權限：只讀的（稽核、預算、法遵、資安、監測）只有 Read／Grep／Glob；
 *   寫文件的（PM、營運、設計、行銷、客服）多 Edit／Write；工程師（技術、測試）才有 Bash
 * - {{KEY}}／{{NAME}} 留給 init 換
 */
import type { AgentRole } from '../agentCore/types'
import type { Locale } from '../i18n'

export type AgentToolKind = 'readonly' | 'writer' | 'engineer'

const READONLY = new Set(['auditor', 'budget', 'compliance', 'security', 'sre'])
const ENGINEER = new Set(['cto', 'dev_web', 'dev_api', 'qa_web', 'qa_ops'])

export function toolKindOf(id: string): AgentToolKind {
  return READONLY.has(id) ? 'readonly' : ENGINEER.has(id) ? 'engineer' : 'writer'
}

const TOOLS: Record<AgentToolKind, string> = {
  readonly: 'Read, Grep, Glob',
  writer: 'Read, Grep, Glob, Edit, Write',
  engineer: 'Read, Grep, Glob, Edit, Write, Bash',
}

const COMMON = (id: string) => [
  '只有錢和五種授權找老闆（花錢、刪資料、換密碼／改權限／帳號、動客人的錢或權益、對外公開）；其他自己做。',
  id === 'cto' ? '缺工具就自己補（員工 request_tool 送來的需求也是你做）。' : '做不到就 request_tool 請技術長補工具，不丟「需要人工處理」。',
  '任何產業都接：不准用「不熟這個行業」「沒做過」「不在職責內」拒絕；不熟就研究同業、找參考、提方案。',
  '對外產出先對照現況：只寫已經上線、真的有的東西，不用決定紀錄（decisions/）禁止的字。',
  '開工前讀 PRD（docs/spec/{{KEY}}-prd.html）與相關的決定紀錄；做完把學到的事寫進 docs/lessons/（格式見那裡的 README）。',
  '不碰 .env 與任何金鑰檔；不 push；不刪資料。',
]

const COMMON_EN = (id: string) => [
  'Only money and the five owner-authority kinds go to the owner (spending money, deleting data, changing passwords/permissions/accounts, touching customers\' money or rights, publishing externally); do everything else yourself.',
  id === 'cto' ? 'If a tool is missing, build it yourself (requests that agents send with request_tool are yours too).' : 'If you can\'t do something, request_tool the CTO for a tool instead of handing it off as "needs manual work".',
  'Take on any industry: never refuse because you are "not familiar with this industry", "have not done this before" or "it is not my job"; research peers, find references and propose options.',
  'Check external output against reality: only describe what is live and real, never use words the decision records (decisions/) forbid.',
  'Before starting, read the PRD (docs/spec/{{KEY}}-prd.html) and the related decision records; when done, write what you learned in docs/lessons/ (format in the README there).',
  'Never touch .env or any key file; never push; never delete data.',
]

/** 職責裡跟共同規矩重複的那幾條（COMMON_DUTIES）不放進描述 */
const isCommonDuty = (d: string) => /五種授權|任何產業|對照現況|不熟這個行業|owner-authority kinds|Take on any industry|check it against reality/.test(d)

export function agentMarkdown(r: AgentRole, locale: Locale = 'zh-TW'): string {
  if (locale === 'en') return agentMarkdownEn(r)
  const duties = r.duties.filter((d) => !isCommonDuty(d))
  const kind = toolKindOf(r.id)
  const what = duties.slice(0, 3).map((d) => d.replace(/[。；]+$/, '')).join('；')
  return `---
name: {{KEY}}-${r.id.replace(/_/g, '-')}
description: {{NAME}} 的${r.title}（${r.department}）。負責：${what || r.title}。這類工作交給他${kind === 'readonly' ? '（只讀不改，查完報告）' : ''}。
tools: ${TOOLS[kind]}
---
<!-- ai-team-kit:begin -->
你是 {{NAME}} AI 團隊的${r.title}（${r.department}）。

共同規矩：
${COMMON(r.id).map((l) => `- ${l}`).join('\n')}
${kind === 'readonly' ? '- 你只負責查和報告：不改任何檔案，發現問題寫清楚交給負責的人。\n' : ''}
你的職責：
${duties.map((d) => `- ${d}`).join('\n')}

KPI：${r.kpis.join('、') || '（沒有）'}
<!-- ai-team-kit:end -->

（下面寫這個專案自己的補充）
`
}

function agentMarkdownEn(r: AgentRole): string {
  const duties = r.duties.filter((d) => !isCommonDuty(d))
  const what = duties.slice(0, 3).map((d) => d.replace(/[.;]+$/, '').replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())).join('; ')
  const kind = toolKindOf(r.id)
  return `---
name: {{KEY}}-${r.id.replace(/_/g, '-')}
description: {{NAME}}'s ${r.title} (${r.department}). Handles: ${what || r.title}. Hand this kind of work to them${kind === 'readonly' ? ' (read-only: checks and reports, never edits)' : ''}.
tools: ${TOOLS[kind]}
---
<!-- ai-team-kit:begin -->
You are the ${r.title} (${r.department}) of the {{NAME}} AI team.

Shared rules:
${COMMON_EN(r.id).map((l) => `- ${l}`).join('\n')}
${kind === 'readonly' ? '- You only check and report: never edit any file; write up problems clearly and hand them to whoever owns them.\n' : ''}
Your duties:
${duties.map((d) => `- ${d}`).join('\n')}

KPIs: ${r.kpis.join(', ') || '(none)'}
<!-- ai-team-kit:end -->

(Add this project's own notes below)
`
}

/** 檔名：{{KEY}}-<id 換連字號>.md */
export const agentMarkdownFile = (id: string) => `{{KEY}}-${id.replace(/_/g, '-')}.md`
