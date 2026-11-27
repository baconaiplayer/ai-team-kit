import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'video',
  title: "Short Video Director",
  department: "Marketing",
  reportsTo: 'ops_pm',
  duties: [
    "Make short videos (zero-cost local tools first)",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, make_video: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_video',
  enabledByDefault: false,
  stage: 'partial',
})
