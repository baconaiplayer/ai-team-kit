import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'seo',
  title: "SEO Specialist",
  department: "Marketing",
  reportsTo: 'ops_pm',
  duties: [
    "Watch search performance; assign articles and title fixes",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, seo_watch: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_seo',
  enabledByDefault: false,
  stage: 'partial',
})
