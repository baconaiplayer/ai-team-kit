/**
 * 套 migrations/aiteam/*.sql：照編號一支一支跑、登記到 <schema>._kit_migrations（檔名＋md5）。
 *
 *   await applyMigrations({ client, schema: project.schema })        // 正式用：每支自己一個交易
 *   await applyMigrations({ client, schema, transaction: false })    // 呼叫端已經開了交易（測試、STG 驗證後 ROLLBACK）
 *
 * schema 不是 aiteam 時，把 SQL 裡獨立的 aiteam 換成那個名字（索引名裡的 idx_aiteam_ 不動）。
 * 已登記、md5 一樣的跳過；md5 不一樣＝那支被改過（migration 只加不改）→ 丟錯，不硬跑。
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'migrations', 'aiteam')

export interface QueryClient {
  query(sql: string, vals?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
}

export function listMigrations(dir = MIGRATIONS_DIR): { file: string; sql: string; md5: string }[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = readFileSync(join(dir, file), 'utf8')
      return { file, sql, md5: createHash('md5').update(sql).digest('hex') }
    })
}

export function sqlForSchema(sql: string, schema: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error(`schema 名稱不合法：${schema}`)
  return schema === 'aiteam' ? sql : sql.replace(/\baiteam\b/g, schema)
}

export async function applyMigrations(o: { client: QueryClient; schema?: string; dir?: string; transaction?: boolean }): Promise<{ applied: string[]; skipped: string[] }> {
  const schema = o.schema ?? 'aiteam'
  const tx = o.transaction ?? true
  const applied: string[] = []
  const skipped: string[] = []
  for (const m of listMigrations(o.dir)) {
    const reg = await o.client.query(`SELECT to_regclass($1) AS t`, [`"${schema}"._kit_migrations`])
    let prev: string | null = null
    if (reg.rows[0]?.t) {
      const r = await o.client.query(`SELECT md5 FROM "${schema}"._kit_migrations WHERE filename = $1`, [m.file])
      prev = (r.rows[0]?.md5 as string | undefined) ?? null
    }
    if (prev === m.md5) { skipped.push(m.file); continue }
    if (prev && prev !== m.md5) throw new Error(`${m.file} 已經跑過但內容被改了（migration 只加不改，要改請開新檔）`)
    if (tx) await o.client.query('BEGIN')
    try {
      await o.client.query(sqlForSchema(m.sql, schema))
      await o.client.query(`INSERT INTO "${schema}"._kit_migrations (filename, md5) VALUES ($1, $2) ON CONFLICT (filename) DO UPDATE SET md5 = EXCLUDED.md5, applied_at = now()`, [m.file, m.md5])
      if (tx) await o.client.query('COMMIT')
    } catch (e) {
      if (tx) await o.client.query('ROLLBACK')
      throw new Error(`${m.file} 失敗：${(e as Error).message}`)
    }
    applied.push(m.file)
  }
  return { applied, skipped }
}

/** 已登記的 migration（檔名 → md5）；還沒有 _kit_migrations 回空 */
export async function appliedMigrations(client: QueryClient, schema = 'aiteam'): Promise<Record<string, string>> {
  const reg = await client.query(`SELECT to_regclass($1) AS t`, [`"${schema}"._kit_migrations`])
  if (!reg.rows[0]?.t) return {}
  const r = await client.query(`SELECT filename, md5 FROM "${schema}"._kit_migrations`)
  return Object.fromEntries(r.rows.map((x) => [String(x.filename), String(x.md5)]))
}

/** 在一個交易裡把全部 migration 跑一遍（含再跑一次確認可重跑），最後 ROLLBACK：驗證用，不留任何東西 */
export async function verifyMigrations(client: QueryClient, schema = 'aiteam'): Promise<{ files: string[]; tables: number }> {
  await client.query('BEGIN')
  try {
    const files = listMigrations()
    for (const m of files) await client.query(sqlForSchema(m.sql, schema))
    for (const m of files) await client.query(sqlForSchema(m.sql, schema))
    const r = await client.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = $1`, [schema])
    return { files: files.map((f) => f.file), tables: Number(r.rows[0]?.n ?? 0) }
  } finally {
    await client.query('ROLLBACK')
  }
}
