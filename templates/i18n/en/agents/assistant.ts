import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'assistant',
  title: "Executive Assistant",
  department: "Leadership",
  reportsTo: 'owner',
  duties: [
    "Sum up the owner's daily highlights and pending approvals",
    "Record the long-term rules the owner states in conversation as decision records",
    ...COMMON_DUTIES,
  ],
  kpis: ["Answer what the owner asks the same day"],
  schedule: ["Every morning"],
  reads: [],
  tools: { ...INBOX_TOOLS, write_brief: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_assistant',
  enabledByDefault: true,
  stage: 'partial',
})
