/**
 * /api/cron/site-release template (Next.js App Router). Copy to app/api/cron/site-release/route.ts.
 * The work machine's npx ai-team-kit worker release calls it every 30 minutes: status → plan (sends the commit list) → push → report; prd once a day (rewrites the PRD roadmap).
 * When the project's deploy watcher decides to roll back, it calls { action:'rollbacks', rows:[{ commit_sha, rollback_status:'done', live_at, note }] }.
 * The release-day cadence is `release` in aiteam.config.ts (anchor, interval, hour); flag site_auto_release (off by default). All logic is in the kit's createSiteRelease().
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
