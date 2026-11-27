import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'coo',
  title: '營運長',
  department: '高層',
  reportsTo: 'owner',
  duties: [
    "帶整個團隊：接手逾期與失敗的任務、改派或拆小",
    "主持老闆會議：一件一件帶所有待確認，用講的確認結論",
    "每週一替每位員工排本週計劃",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["收件匣每 15 分鐘", "每週一排計劃"],
  reads: [],
  tools: { ...INBOX_TOOLS, reassign_task: 'L3', run_inbox: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_coo',
  enabledByDefault: true,
  stage: 'partial',
})
