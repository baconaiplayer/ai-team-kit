import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'compliance',
  title: '法遵審查',
  department: '風控法遵',
  reportsTo: 'coo',
  duties: [
    "對外文字發出前看法規與平台規範",
    "看檢舉與禁用字命中",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有對外內容時", "每天"],
  reads: [],
  tools: { ...INBOX_TOOLS, compliance_review: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_compliance',
  enabledByDefault: true,
  stage: 'partial',
})
