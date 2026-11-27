import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'cs',
  title: "Customer Support",
  department: "Customer Service",
  reportsTo: 'ops_pm',
  duties: [
    "Reply to customer messages and collect FAQs",
    "For refunds and anything else touching customers' rights, only write a recommendation; a person presses the button",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, reply_customer: 'L2' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_cs',
  enabledByDefault: false,
  stage: 'partial',
})
