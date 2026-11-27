import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'compliance',
  title: "Compliance Reviewer",
  department: "Risk & Compliance",
  reportsTo: 'coo',
  duties: [
    "Check external copy against laws and platform rules before it goes out",
    "Review reports and forbidden-word hits",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["When there is external content", "Daily"],
  reads: [],
  tools: { ...INBOX_TOOLS, compliance_review: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_compliance',
  enabledByDefault: true,
  stage: 'partial',
})
