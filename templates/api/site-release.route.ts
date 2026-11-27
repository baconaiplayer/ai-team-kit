/**
 * /api/cron/site-release 範本（Next.js App Router）。複製成 app/api/cron/site-release/route.ts。
 * 工作主機的 npx ai-team-kit worker release 每 30 分鐘打它：status → plan（送 commit 清單）→ 推 → report；每天 prd 一次（重寫 PRD 開發路線）。
 * 專案的部署盯盤判退版時打 { action:'rollbacks', rows:[{ commit_sha, rollback_status:'done', live_at, note }] }。
 * 上線日節奏在 aiteam.config.ts 的 release（錨點、間隔、時刻）；開關 site_auto_release（預設關）。邏輯全在模組的 createSiteRelease()。
 */
import { NextRequest, NextResponse } from 'next/server'
import { createAgentCore, createOwnerAlerts, createSiteRelease, handleSiteRelease, PgStore } from '@baconaiplayer/ai-team-kit'
import project, { release as releaseConfig } from '@/aiteam.config'
import { roles } from '@/agents'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let rel: ReturnType<typeof createSiteRelease> | null = null
function getRelease() {
  if (rel) return rel
  const store = new PgStore({ connectionString: process.env.AITEAM_DATABASE_URL!, schema: project.schema })
  const core = createAgentCore({ project, store })
  for (const r of roles) core.defineRole(r)
  rel = createSiteRelease({ core, config: releaseConfig, alerts: createOwnerAlerts({ core }) })
  return rel
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const r = await handleSiteRelease({ headers: req.headers, body }, { release: getRelease(), secret: process.env.CRON_SECRET })
  return NextResponse.json(r.body, { status: r.status })
}
