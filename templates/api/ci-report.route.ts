/**
 * /api/cron/ci-report 範本（Next.js App Router）。複製成 app/api/cron/ci-report/route.ts。
 * CI（templates/.github/workflows/tests.yml，或工作主機本機跑同一套指令）開始、結束各打一次：
 *   { phase:'start'|'finish', run_id, branch, sha, event, run_url?, commit_title?, results?:{組名:結果}, failed_tests?:[] }
 * 紅燈開 ci_fix 給技術長（收件匣排本機開發修）、轉綠自動結案。邏輯全在模組的 createCiReporter()。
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
