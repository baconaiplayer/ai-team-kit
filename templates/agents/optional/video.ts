import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'video',
  title: '短影音導演',
  department: '行銷部',
  reportsTo: 'ops_pm',
  duties: [
    "做短影音（本機零成本優先）",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, make_video: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_video',
  enabledByDefault: false,
  stage: 'partial',
})
