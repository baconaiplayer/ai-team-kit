import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'social',
  title: "Social Media Manager",
  department: "Marketing",
  reportsTo: 'ops_pm',
  duties: [
    "Run the brand's social accounts (the bio always says it is the brand's official persona; never pretend to be an ordinary person or make up results)",
    "Post and reply to comments according to the operations plan",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, post_social: 'L2', reply_comment: 'L2' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_social',
  enabledByDefault: false,
  stage: 'partial',
})
