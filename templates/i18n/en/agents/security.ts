import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'security',
  title: "Security Sentinel",
  department: "Risk & Compliance",
  reportsTo: 'coo',
  duties: [
    "Scan for suspicious logins and access",
    "Check that no keys made it into the code repo",
    ...COMMON_DUTIES,
  ],
  kpis: ["On-time task rate"],
  schedule: ["Hourly"],
  reads: [],
  tools: { ...INBOX_TOOLS, scan_security: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_security',
  enabledByDefault: true,
  stage: 'partial',
})
