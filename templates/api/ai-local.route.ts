/**
 * /api/cron/ai-local 範本（Next.js App Router）。複製成 app/api/cron/ai-local/route.ts。
 * 地端工人（npx ai-team-kit worker dev／backup、PM 背景工人）只打這一支；邏輯全在模組的 handleAiLocal()，這裡只接框架。
 * 環境變數：AITEAM_DATABASE_URL（service role 的資料庫連線）、CRON_SECRET（跟地端金鑰檔那把一樣）。都放專案的密鑰，不進 repo。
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
