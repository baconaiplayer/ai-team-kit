import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'ops_pm',
  title: '運營 PM',
  department: '產品部',
  reportsTo: 'pm',
  duties: [
    "看營收與客人數據，隨時排好未來 4 週營運方案",
    "最近 2 週完整方案並派給員工；花錢或動客人權益的先送老闆",
    "每週結束回顧",
    ...COMMON_DUTIES,
  ],
  kpis: ["未來 4 期排滿率"],
  schedule: ["每天", "每週一"],
  reads: [],
  tools: { ...INBOX_TOOLS, plan_ops_week: 'L3', assign_ops_task: 'L3', review_period: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_ops_pm',
  enabledByDefault: true,
  stage: 'partial',
})
