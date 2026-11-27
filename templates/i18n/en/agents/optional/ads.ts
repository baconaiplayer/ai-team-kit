import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'ads',
  title: "Ads Specialist",
  department: "Marketing",
  reportsTo: 'ops_pm',
  duties: [
    "Plan ads (with a budget of 0, they only go on the wish list)",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, plan_ads: 'L3', launch_campaign: 'L1' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_ads',
  enabledByDefault: false,
  stage: 'partial',
})
