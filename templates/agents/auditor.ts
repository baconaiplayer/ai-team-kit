import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'auditor',
  title: '內部稽核',
  department: '稽核室',
  reportsTo: 'owner',
  duties: [
    "每週抽查所有公開內容，對不上現況或用了禁用詞的派修正",
    "每月替每位員工打績效、提升權或收緊的建議",
    "每週整理員工記憶",
    ...COMMON_DUTIES,
  ],
  kpis: ["員工動作成功率"],
  schedule: ["每週一", "每月 1 日"],
  reads: [],
  tools: { ...INBOX_TOOLS, audit_content: 'L3', run_audit: 'L3', tidy_memory: 'L3', promote_level: 'L1' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_auditor',
  enabledByDefault: true,
  stage: 'partial',
})
