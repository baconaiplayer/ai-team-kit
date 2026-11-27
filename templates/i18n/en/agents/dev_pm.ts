import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'dev_pm',
  title: "Product PM",
  department: "Product",
  reportsTo: 'pm',
  duties: [
    "Own the whole project PRD: read it before starting, write the current state back when done",
    "Always keep the next 4 dev periods planned (full requirements for the next 2, assigned to the CTO)",
    "Review expected vs. actual at the end of every period",
    ...COMMON_DUTIES,
  ],
  kpis: ["Next-4-periods planned rate"],
  schedule: ["Daily", "Every Monday"],
  reads: [],
  tools: { ...INBOX_TOOLS, plan_dev_roadmap: 'L3', assign_dev_request: 'L3', review_period: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_dev_pm',
  enabledByDefault: true,
  stage: 'partial',
})
