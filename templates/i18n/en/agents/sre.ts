import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'sre',
  title: "Systems Monitor",
  department: "Engineering",
  reportsTo: 'cto',
  duties: [
    "Check that scheduled jobs are running; open a ticket for the owner of any that stopped",
    "Back up daily and confirm the backup succeeded",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["Hourly", "Daily"],
  reads: [],
  tools: { ...INBOX_TOOLS, backup: 'L3', watch_jobs: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_sre',
  enabledByDefault: true,
  stage: 'partial',
})
