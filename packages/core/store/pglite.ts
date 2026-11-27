/**
 * 內建資料庫：PGlite（Postgres 編成 WebAssembly，跑在 Node 裡面）。新手不用裝 Docker、不用 Supabase，資料放在專案旁邊的一個資料夾。
 * 跟正式的 Postgres 用同一份 PgStore、同一套 migration；這裡只做一個「看起來像 pg.Pool」的轉接頭。
 *
 *   const { store, close } = await openLocalStore({ dir: '~/.ai-team-kit/<代號>/db', schema: project.schema })
 *
 * 注意：PGlite 是單一連線、單一程序；給一台電腦上的 `ai-team-kit start` 用。要多台機器一起用就換成真的 Postgres（設 AITEAM_DATABASE_URL）。
 */
import { mkdirSync } from 'node:fs'
import type pg from 'pg'
import { PGlite } from '@electric-sql/pglite'
import { KIT_PG_TYPES, PgStore } from './pg'
import { applyMigrations } from './migrate'

type QueryConfig = string | { text: string; values?: unknown[] }

/** 型別轉換跟 PgStore 一樣：時間回 ISO、日期回 YYYY-MM-DD、numeric／bigint 回 number */
const PARSE_OIDS = [1184, 1114, 1082, 1700, 20]
const parsers = Object.fromEntries(PARSE_OIDS.map((oid) => [oid, (KIT_PG_TYPES as unknown as { getTypeParser(o: number): (v: string) => unknown }).getTypeParser(oid)]))

/** PGlite → pg.Pool 的最小介面（query、connect／release、end）。查詢由 PGlite 自己排隊，一次一句 */
export function pglitePool(db: PGlite): pg.Pool {
  const query = async (cfg: QueryConfig, values?: unknown[]) => {
    const text = typeof cfg === 'string' ? cfg : cfg.text
    const vals = typeof cfg === 'string' ? values : (cfg.values ?? values)
    // 有參數走 extended protocol；沒有參數可能是多句（migration），用 exec
    if (!vals?.length && /;\s*\S/.test(text.trim().replace(/;\s*$/, ''))) {
      const rs = await db.exec(text)
      const last = rs[rs.length - 1]
      return { rows: (last?.rows ?? []) as Record<string, unknown>[], rowCount: last?.affectedRows ?? 0 }
    }
    const r = await db.query<Record<string, unknown>>(text, (vals ?? []) as unknown[], { parsers })
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }
  }
  const client = { query, release: () => undefined }
  return { query, connect: async () => client, end: async () => { await db.close() }, on: () => undefined } as unknown as pg.Pool
}

export interface LocalStoreOptions {
  /** 資料放哪個資料夾；不給＝只在記憶體（測試用） */
  dir?: string
  schema?: string
}

/** 開內建資料庫：建資料夾、套 migration、回 PgStore */
export async function openLocalStore(o: LocalStoreOptions = {}): Promise<{ store: PgStore; pool: pg.Pool; db: PGlite; close: () => Promise<void> }> {
  if (o.dir) mkdirSync(o.dir, { recursive: true })
  const db = o.dir ? new PGlite(o.dir) : new PGlite()
  await db.waitReady
  const pool = pglitePool(db)
  const schema = o.schema ?? 'aiteam'
  const c = await pool.connect()
  await applyMigrations({ client: c as unknown as pg.PoolClient, schema })
  const store = new PgStore({ pool, schema })
  return { store, pool, db, close: async () => { await db.close() } }
}
