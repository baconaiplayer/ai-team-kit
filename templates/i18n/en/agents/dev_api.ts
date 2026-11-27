import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'dev_api',
  title: "Backend Engineer",
  department: "Engineering",
  reportsTo: 'cto',
  duties: [
    "Build the backend, database and scheduled jobs from the PRD",
    "Write migrations (add only, never change; grant permissions in the same migration that creates a table) and tests",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a dev request"],
  reads: [],
  tools: { ...INBOX_TOOLS, dev_change: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_dev_api',
  enabledByDefault: true,
  stage: 'partial',
})
