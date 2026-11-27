import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'cs',
  title: '客服專員',
  department: '客服部',
  reportsTo: 'ops_pm',
  duties: [
    "回客人訊息、整理常見問題",
    "退款等動客人權益的只寫建議，由人按",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, reply_customer: 'L2' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_cs',
  enabledByDefault: false,
  stage: 'partial',
})
