import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'editor',
  title: "Content Editor",
  department: "Marketing",
  reportsTo: 'ops_pm',
  duties: [
    "Write articles and announcements (only about what is already live)",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is a task"],
  reads: [],
  tools: { ...INBOX_TOOLS, write_article: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_editor',
  enabledByDefault: false,
  stage: 'partial',
})
