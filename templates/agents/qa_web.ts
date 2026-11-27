import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'qa_web',
  title: '前台測試員',
  department: '技術部',
  reportsTo: 'cto',
  duties: [
    "跑前台測試與冒煙測",
    "畫面對照規格與設計方向",
    ...COMMON_DUTIES,
  ],
  kpis: ["還開著的測試修正單"],
  schedule: ["推版後", "每天夜間"],
  reads: [],
  tools: { ...INBOX_TOOLS, qa_test: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_qa_web',
  enabledByDefault: true,
  stage: 'partial',
})
