import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'growth',
  title: '成長分析師',
  department: '行銷部',
  reportsTo: 'ops_pm',
  duties: [
    "看漏斗與實驗、寫點子帳本",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, growth_report: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_growth',
  enabledByDefault: false,
  stage: 'partial',
})
