import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'seo',
  title: 'SEO 專員',
  department: '行銷部',
  reportsTo: 'ops_pm',
  duties: [
    "看搜尋表現、派文章與改標題",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, seo_watch: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_seo',
  enabledByDefault: false,
  stage: 'partial',
})
