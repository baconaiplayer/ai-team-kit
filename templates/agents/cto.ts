import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'cto',
  title: '技術長',
  department: '技術部',
  reportsTo: 'coo',
  duties: [
    "替員工補缺的工具（唯讀 view 或本機寫程式）",
    "修紅燈的測試",
    "審開發需求與程式",
    ...COMMON_DUTIES,
  ],
  kpis: ["補工具平均時數", "還開著的測試修正單"],
  schedule: ["本機開發每 10 分鐘"],
  reads: [],
  tools: { ...INBOX_TOOLS, dev_change: 'L3', check_tool: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_cto',
  enabledByDefault: true,
  stage: 'partial',
})
