import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'growth',
  title: "Growth Analyst",
  department: "Marketing",
  reportsTo: 'ops_pm',
  duties: [
    "Watch funnels and experiments; keep the idea ledger",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, growth_report: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_growth',
  enabledByDefault: false,
  stage: 'partial',
})
