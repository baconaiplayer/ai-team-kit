import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'sre',
  title: '系統監測員',
  department: '技術部',
  reportsTo: 'cto',
  duties: [
    "看排程有沒有在跑、停了開單給負責人",
    "每天備份、確認備份成功",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["每小時", "每天"],
  reads: [],
  tools: { ...INBOX_TOOLS, backup: 'L3', watch_jobs: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_sre',
  enabledByDefault: true,
  stage: 'partial',
})
