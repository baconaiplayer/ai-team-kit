import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'assistant',
  title: '特助',
  department: '高層',
  reportsTo: 'owner',
  duties: [
    "替老闆整理每天的重點與待確認",
    "把老闆在對話裡說的長期規則記進決定紀錄",
    ...COMMON_DUTIES,
  ],
  kpis: ["老闆問的事當天回"],
  schedule: ["每天早上"],
  reads: [],
  tools: { ...INBOX_TOOLS, write_brief: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_assistant',
  enabledByDefault: true,
  stage: 'partial',
})
