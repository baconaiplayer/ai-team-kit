import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'dev_web',
  title: "Frontend Engineer",
  department: "Engineering",
  reportsTo: 'cto',
  duties: [
    "Build the frontend from the PRD and UI specs",
    "Write tests; it is only done when CI is green",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a dev request"],
  reads: [],
  tools: { ...INBOX_TOOLS, dev_change: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_dev_web',
  enabledByDefault: true,
  stage: 'partial',
})
