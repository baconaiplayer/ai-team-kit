import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'pm',
  title: '資深產品經理',
  department: '產品部',
  reportsTo: 'coo',
  duties: [
    "管開發 PM 與運營 PM：4 期有沒有排滿、回顧有沒有跑、內容對不對、跟版更撞不撞期",
    "審 PM 的產出（交叉審查）",
    "每天追逾期任務",
    ...COMMON_DUTIES,
  ],
  kpis: ["未來 4 期排滿率"],
  schedule: ["每天"],
  reads: [],
  tools: { ...INBOX_TOOLS, follow_up_tasks: 'L3', review_pm_team: 'L3', review_output: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_pm',
  enabledByDefault: true,
  stage: 'partial',
})
