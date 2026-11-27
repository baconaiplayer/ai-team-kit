/**
 * /api/cron/ai-local template (Next.js App Router). Copy to app/api/cron/ai-local/route.ts.
 * Local workers (npx ai-team-kit worker dev / backup, the PM background worker) only call this route; all logic is in the kit's handleAiLocal(), this file only wires up the framework.
 * Environment: AITEAM_DATABASE_URL (service-role database connection), CRON_SECRET (same as the one in the local secrets file). Both go in the project's secrets, never in the repo.
 */
import { NextRequest, NextResponse } from 'next/server'
import { handleAiLocal, PgStore } from '@baconaiplayer/ai-team-kit'
import project from '@/aiteam.config'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

let store: PgStore | null = null
const db = () => (store ??= new PgStore({ connectionString: process.env.AITEAM_DATABASE_URL!, schema: project.schema }))

async function handle(req: NextRequest) {
  const body = req.method === 'POST' ? await req.json().catch(() => null) : undefined
  const r = await handleAiLocal({ method: req.method, headers: req.headers, body }, { store: db(), secret: process.env.CRON_SECRET })
  return NextResponse.json(r.body, { status: r.status })
}

export const GET = handle
export const POST = handle
