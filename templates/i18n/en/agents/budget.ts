import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'budget',
  title: "Budget Manager",
  department: "Finance",
  reportsTo: 'coo',
  duties: [
    "Watch each agent's budget and wish list",
    "Assess any spending proposal before it goes to the owner",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["Every Monday"],
  reads: [],
  tools: { ...INBOX_TOOLS, review_budgets: 'L3', raise_ai_cap: 'L1' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_budget',
  enabledByDefault: true,
  stage: 'partial',
})
