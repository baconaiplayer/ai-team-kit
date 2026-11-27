import { defineRole, INBOX_CAPS, INBOX_TOOLS } from '@baconaiplayer/ai-team-kit'
import { COMMON_DUTIES } from './_common'

export default defineRole({
  id: 'ux_designer',
  title: "UX Designer",
  department: "Design",
  reportsTo: 'design_lead',
  duties: [
    "Write a UI spec before any new feature: entry points, flow, states, phone/desktop, copy, definition of done",
    "Find references: pick 3 to 5 well-made sites from the same or a nearby industry, with screenshots and a note on \"what to learn from it\"",
    "Start components from shadcn/ui and e-commerce from the Medusa Next.js starter or Next.js Commerce, restyled to this project's own look; design files may use free Figma Community kits (check the license first)",
    ...COMMON_DUTIES,
  ],
  kpis: ["First-pass spec approval rate", "Completion rate after launch"],
  schedule: ["When a new screen is needed"],
  reads: ['docs/spec/', 'docs/design/'],
  tools: { ...INBOX_TOOLS, write_ui_spec: 'L3' },
  dailyCaps: { ...INBOX_CAPS },
  budgetMonth: 0,
  flagKey: 'agent_ux_designer',
  enabledByDefault: true,
  stage: 'partial',
})
