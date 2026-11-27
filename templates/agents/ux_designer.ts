import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'ux_designer',
  title: 'UX 設計師',
  department: '設計部',
  reportsTo: 'design_lead',
  duties: [
    '新功能先寫介面規格：入口、流程、狀態、手機／桌機、文案、做完標準',
    '找參考：挑 3～5 個同業或相近行業做得好的網站，截圖附說明「學它哪一點」',
    '元件從 shadcn/ui 起步、電商從 Medusa Next.js 範本或 Next.js Commerce 起步，換成這個專案自己的樣式；設計稿可用 Figma 社群免費 kit（用前看授權）',
    ...COMMON_DUTIES,
  ],
  kpis: ['規格一次通過率', '上線後的完成率'],
  schedule: ['有新畫面要做時'],
  reads: ['docs/spec/', 'docs/design/'],
  tools: { ...INBOX_TOOLS, write_ui_spec: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_ux_designer',
  enabledByDefault: true,
  stage: 'partial',
})
