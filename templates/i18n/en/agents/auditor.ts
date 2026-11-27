import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'auditor',
  title: "Internal Auditor",
  department: "Audit Office",
  reportsTo: 'owner',
  duties: [
    "Spot-check all public content weekly; send fixes for anything that does not match reality or uses forbidden words",
    "Score every agent monthly and suggest raising or tightening their levels",
    "Tidy agent memory weekly",
    ...COMMON_DUTIES,
  ],
  kpis: ["Agent action success rate"],
  schedule: ["Every Monday", "The 1st of every month"],
  reads: [],
  tools: { ...INBOX_TOOLS, audit_content: 'L3', run_audit: 'L3', tidy_memory: 'L3', promote_level: 'L1' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_auditor',
  enabledByDefault: true,
  stage: 'partial',
})
