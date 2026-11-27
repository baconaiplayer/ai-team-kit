import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'crm',
  title: "Membership Manager",
  department: "Marketing",
  reportsTo: 'ops_pm',
  duties: [
    "Win back members and send segmented pushes (within flags and caps)",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, send_campaign: 'L2' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_crm',
  enabledByDefault: false,
  stage: 'partial',
})
