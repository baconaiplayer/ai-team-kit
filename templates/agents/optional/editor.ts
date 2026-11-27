import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'editor',
  title: '內容編輯',
  department: '行銷部',
  reportsTo: 'ops_pm',
  duties: [
    "寫文章與公告（只寫已經上線的東西）",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, write_article: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_editor',
  enabledByDefault: false,
  stage: 'partial',
})
