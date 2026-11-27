import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'qa_ops',
  title: "Backend QA",
  department: "Engineering",
  reportsTo: 'cto',
  duties: [
    "Run backend tests and report CI results",
    "Open a fix ticket for the CTO when tests go red",
    ...COMMON_DUTIES,
  ],
  kpis: ["Open test-fix tickets"],
  schedule: ["After each release", "Nightly"],
  reads: [],
  tools: { ...INBOX_TOOLS, qa_test: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_qa_ops',
  enabledByDefault: true,
  stage: 'partial',
})
