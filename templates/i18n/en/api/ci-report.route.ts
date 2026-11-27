/**
 * /api/cron/ci-report template (Next.js App Router). Copy to app/api/cron/ci-report/route.ts.
 * CI (templates/.github/workflows/tests.yml, or the same commands run locally on the work machine) calls it once at start and once at finish:
 *   { phase:'start'|'finish', run_id, branch, sha, event, run_url?, commit_title?, results?:{group:result}, failed_tests?:[] }
 * Red opens a ci_fix for the CTO (the inbox queues it for local dev); green closes it automatically. All logic is in the kit's createCiReporter().
 */
import { NextRequest, NextResponse } from 'next/server'
import { createAgentCore, createCiReporter, handleCiReport, PgStore } from '@baconaiplayer/ai-team-kit'
import project from '@/aiteam.config'
import { roles } from '@/agents'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let reporter: ReturnType<typeof createCiReporter> | null = null
function getReporter() {
  if (reporter) return reporter
  const store = new PgStore({ connectionString: process.env.AITEAM_DATABASE_URL!, schema: project.schema })
  const core = createAgentCore({ project, store })
  for (const r of roles) core.defineRole(r)
  reporter = createCiReporter({ core })
  return reporter
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  const r = await handleCiReport({ headers: req.headers, body }, { reporter: getReporter(), secret: process.env.CRON_SECRET })
  return NextResponse.json(r.body, { status: r.status })
}
