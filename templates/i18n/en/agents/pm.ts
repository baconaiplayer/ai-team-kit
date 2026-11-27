import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'pm',
  title: "Senior Product Manager",
  department: "Product",
  reportsTo: 'coo',
  duties: [
    "Manage the Product PM and Operations PM: are the 4 periods planned, did reviews run, is the content right, does it clash with releases",
    "Review the PMs' output (cross-review)",
    "Chase overdue tasks daily",
    ...COMMON_DUTIES,
  ],
  kpis: ["Next-4-periods planned rate"],
  schedule: ["Daily"],
  reads: [],
  tools: { ...INBOX_TOOLS, follow_up_tasks: 'L3', review_pm_team: 'L3', review_output: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_pm',
  enabledByDefault: true,
  stage: 'partial',
})
