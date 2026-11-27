import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'cto',
  title: "CTO",
  department: "Engineering",
  reportsTo: 'coo',
  duties: [
    "Build the tools agents are missing (read-only views or local code changes)",
    "Fix failing tests",
    "Review dev requests and code",
    ...COMMON_DUTIES,
  ],
  kpis: ["Average hours to build a tool", "Open test-fix tickets"],
  schedule: ["Local dev every 10 minutes"],
  reads: [],
  tools: { ...INBOX_TOOLS, dev_change: 'L3', check_tool: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_cto',
  enabledByDefault: true,
  stage: 'partial',
})
