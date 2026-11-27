import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'security',
  title: '資安哨兵',
  department: '風控法遵',
  reportsTo: 'coo',
  duties: [
    "掃可疑的登入與存取",
    "檢查金鑰沒有進程式庫",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["每小時"],
  reads: [],
  tools: { ...INBOX_TOOLS, scan_security: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_security',
  enabledByDefault: true,
  stage: 'partial',
})
