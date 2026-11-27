import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'budget',
  title: '預算管理',
  department: '財務部',
  reportsTo: 'coo',
  duties: [
    "看每位員工的預算與願望清單",
    "花錢的提案先評估再送老闆",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["每週一"],
  reads: [],
  tools: { ...INBOX_TOOLS, review_budgets: 'L3', raise_ai_cap: 'L1' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_budget',
  enabledByDefault: true,
  stage: 'partial',
})
