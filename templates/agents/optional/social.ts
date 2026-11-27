import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from '../_common'

export default defineRole({
  id: 'social',
  title: '社群經理',
  department: '行銷部',
  reportsTo: 'ops_pm',
  duties: [
    "經營品牌社群帳號（簡介一定寫明是品牌的官方角色，不假裝一般人、不捏造戰績）",
    "照營運方案發文、回留言",
    ...COMMON_DUTIES,
  ],
  kpis: ["任務準時率"],
  schedule: ["有任務時"],
  reads: [],
  tools: { ...INBOX_TOOLS, post_social: 'L2', reply_comment: 'L2' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_social',
  enabledByDefault: false,
  stage: 'partial',
})
