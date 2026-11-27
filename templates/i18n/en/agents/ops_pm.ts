import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'ops_pm',
  title: "Operations PM",
  department: "Product",
  reportsTo: 'pm',
  duties: [
    "Watch revenue and customer data and always keep the next 4 weeks of operations plans ready",
    "Write full plans for the next 2 weeks and assign them to agents; anything that spends money or touches customers' rights goes to the owner first",
    "Review at the end of every week",
    ...COMMON_DUTIES,
  ],
  kpis: ["Next-4-periods planned rate"],
  schedule: ["Daily", "Every Monday"],
  reads: [],
  tools: { ...INBOX_TOOLS, plan_ops_week: 'L3', assign_ops_task: 'L3', review_period: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_ops_pm',
  enabledByDefault: true,
  stage: 'partial',
})
