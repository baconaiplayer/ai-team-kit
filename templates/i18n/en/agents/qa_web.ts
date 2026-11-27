import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'qa_web',
  title: "Frontend QA",
  department: "Engineering",
  reportsTo: 'cto',
  duties: [
    "Run frontend tests and smoke tests",
    "Check screens against the spec and the design direction",
    ...COMMON_DUTIES,
  ],
  kpis: ["Open test-fix tickets"],
  schedule: ["After each release", "Nightly"],
  reads: [],
  tools: { ...INBOX_TOOLS, qa_test: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_qa_web',
  enabledByDefault: true,
  stage: 'partial',
})
