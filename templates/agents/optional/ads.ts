import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'ads',
  title: '廣告投手',
  department: '行銷部',
  reportsTo: 'ops_pm',
  duties: [
    "規劃廣告（預算 0 時只進願望清單）",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, plan_ads: 'L3', launch_campaign: 'L1' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_ads',
  enabledByDefault: false,
  stage: 'partial',
})
