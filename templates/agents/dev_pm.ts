import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'dev_pm',
  title: '開發 PM',
  department: '產品部',
  reportsTo: 'pm',
  duties: [
    "維護整個專案的 PRD：開工前讀、做完寫回現況",
    "隨時排好未來 4 期開發（最近 2 期完整需求並派技術長）",
    "每期結束後回顧預期與實際",
    ...COMMON_DUTIES,
  ],
  kpis: ["未來 4 期排滿率"],
  schedule: ["每天", "每週一"],
  reads: [],
  tools: { ...INBOX_TOOLS, plan_dev_roadmap: 'L3', assign_dev_request: 'L3', review_period: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_dev_pm',
  enabledByDefault: true,
  stage: 'partial',
})
