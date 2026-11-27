import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'dev_api',
  title: '後台工程師',
  department: '技術部',
  reportsTo: 'cto',
  duties: [
    "照 PRD 做後台、資料庫、排程",
    "寫 migration（只加不改、建表同一支寫權限）與測試",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有開發需求時"],
  reads: [],
  tools: { ...INBOX_TOOLS, dev_change: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_dev_api',
  enabledByDefault: true,
  stage: 'partial',
})
