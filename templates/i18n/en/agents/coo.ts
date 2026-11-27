import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'coo',
  title: "COO",
  department: "Leadership",
  reportsTo: 'owner',
  duties: [
    "Lead the whole team: take over overdue and failed tasks, reassign them or split them smaller",
    "Run owner meetings: walk through every pending approval one by one and confirm the outcome out loud",
    "Plan each agent's week every Monday",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["Inbox every 15 minutes", "Weekly plan every Monday"],
  reads: [],
  tools: { ...INBOX_TOOLS, reassign_task: 'L3', run_inbox: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_coo',
  enabledByDefault: true,
  stage: 'partial',
})
