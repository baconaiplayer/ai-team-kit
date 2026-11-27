import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'crm',
  title: '會員經營',
  department: '行銷部',
  reportsTo: 'ops_pm',
  duties: [
    "會員喚回與分群推播（照開關與額度）",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, send_campaign: 'L2' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_crm',
  enabledByDefault: false,
  stage: 'partial',
})
