/**
 * Postgres 版（工作主機本機 Postgres／本機 Supabase）。連線字串只從環境變數來（HUB_DATABASE_URL），不寫進檔案。
 * schema 預設 hub；測試用臨時 schema（sqlForHubSchema 把 migration 裡的 hub. 換掉）。
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { getLocale, tr } from '../../core/i18n'
import { HUB_DEV } from '../messages'
import { HubError, type Account, type AuditRow, type Floor, type HubStore, type Pair, type Project, type SessionRow, type SetupTokenRow, type ThrottleRow } from './types'

export const HUB_MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'migrations', 'hub')

export interface Queryable { query(sql: string, vals?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> }

const SCHEMA_RE = /^[a-z][a-z0-9_]{0,62}$/
export function sqlForHubSchema(sql: string, schema: string): string {
  if (!SCHEMA_RE.test(schema)) throw new Error(tr(HUB_DEV, getLocale())('schemaBadNamed', { s: schema }))
  if (schema === 'hub') return sql
  return sql.replace(/\bhub\./g, `${schema}.`).replace(/SCHEMA IF NOT EXISTS hub\b/g, `SCHEMA IF NOT EXISTS ${schema}`).replace(/ON SCHEMA hub\b/g, `ON SCHEMA ${schema}`)
}

export function listHubMigrations(dir = HUB_MIGRATIONS_DIR) {
  return readdirSync(dir).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort().map((file) => {
    const sql = readFileSync(join(dir, file), 'utf8')
    return { file, sql, md5: createHash('md5').update(sql).digest('hex') }
  })
}

/** 照編號套、登記到 <schema>._kit_migrations；已登記但內容不同 → 丟錯（migration 只加不改） */
export async function applyHubMigrations(client: Queryable, schema = 'hub', o: { transaction?: boolean } = {}) {
  const tx = o.transaction ?? true
  const applied: string[] = []
  for (const m of listHubMigrations()) {
    const reg = await client.query('SELECT to_regclass($1) AS t', [`"${schema}"._kit_migrations`])
    let prev: string | null = null
    if (reg.rows[0]?.t) prev = ((await client.query(`SELECT md5 FROM "${schema}"._kit_migrations WHERE filename = $1`, [m.file])).rows[0]?.md5 as string) ?? null
    if (prev === m.md5) continue
    if (prev) throw new Error(tr(HUB_DEV, getLocale())('migChanged', { f: m.file }))
    if (tx) await client.query('BEGIN')
    try {
      await client.query(sqlForHubSchema(m.sql, schema))
      await client.query(`INSERT INTO "${schema}"._kit_migrations (filename, md5) VALUES ($1, $2) ON CONFLICT (filename) DO UPDATE SET md5 = EXCLUDED.md5`, [m.file, m.md5])
      if (tx) await client.query('COMMIT')
    } catch (e) {
      if (tx) await client.query('ROLLBACK')
      throw new Error(tr(HUB_DEV, getLocale())('migFailed', { f: m.file, e: (e as Error).message }))
    }
    applied.push(m.file)
  }
  return applied
}

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v))
const conflictMsg = (c: string) =>
  c.includes('floors_no') ? '樓層號已被用' : c.includes('floors_project') ? '這個專案已經有一層樓' : c.includes('accounts') ? '帳號已經有了' : c.includes('projects') ? '專案代號已經有了' : '代號已被用'

export class PgHubStore implements HubStore {
  private db: Queryable
  private s: string
  constructor(o: { db?: Queryable; connectionString?: string; schema?: string }) {
    this.s = o.schema ?? 'hub'
    if (!SCHEMA_RE.test(this.s)) throw new Error(tr(HUB_DEV, getLocale())('schemaBad'))
    this.db = o.db ?? new pg.Pool({ connectionString: o.connectionString, max: 4 })
  }
  private t(name: string) { return `"${this.s}".${name}` }
  private async q(sql: string, vals: unknown[] = []) {
    try { return await this.db.query(sql, vals) } catch (e) {
      const err = e as { code?: string; constraint?: string; message: string }
      if (err.code === '23505') throw new HubError('conflict', conflictMsg(err.constraint ?? err.message))
      if (err.code === '23503') throw new HubError('invalid', '關聯的資料不存在')
      if (err.code === '23514') throw new HubError('invalid', '欄位格式不對')
      throw e
    }
  }
  private static project = (r: Record<string, unknown>): Project => ({ key: String(r.key), name: String(r.name), endpoint: (r.endpoint as string) ?? null, floor_secret_enc: (r.floor_secret_enc as string) ?? null, source: r.source as Project['source'], active: !!r.active, created_at: iso(r.created_at)! })
  private static floor = (r: Record<string, unknown>): Floor => ({ key: String(r.key), name: String(r.name), floor_no: Number(r.floor_no), style: String(r.style), project_key: (r.project_key as string) ?? null, active: !!r.active, protected: !!r.protected })
  private static account = (r: Record<string, unknown>): Account => ({ id: Number(r.id), username: String(r.username), nickname: (r.nickname as string) ?? null, password_hash: (r.password_hash as string) ?? null, is_super: !!r.is_super, status: r.status as Account['status'], source: r.source as Account['source'], last_login_at: iso(r.last_login_at) })

  private async patch(table: string, keyCol: string, key: unknown, patch: Record<string, unknown>, touch = true) {
    const cols = Object.keys(patch)
    if (!cols.length) return
    const sets = cols.map((c, i) => `"${c}" = $${i + 2}`)
    if (touch) sets.push('updated_at = now()')
    const r = await this.q(`UPDATE ${this.t(table)} SET ${sets.join(', ')} WHERE "${keyCol}" = $1`, [key, ...cols.map((c) => patch[c])])
    if (!r.rowCount) throw new HubError('not_found', '找不到這筆資料')
  }

  async listProjects() { return (await this.q(`SELECT * FROM ${this.t('projects')} ORDER BY key`)).rows.map(PgHubStore.project) }
  async getProject(key: string) { const r = (await this.q(`SELECT * FROM ${this.t('projects')} WHERE key = $1`, [key])).rows[0]; return r ? PgHubStore.project(r) : null }
  async insertProject(p: Omit<Project, 'created_at'>) {
    const r = await this.q(`INSERT INTO ${this.t('projects')} (key, name, endpoint, floor_secret_enc, source, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [p.key, p.name, p.endpoint, p.floor_secret_enc, p.source, p.active])
    return PgHubStore.project(r.rows[0])
  }
  async updateProject(key: string, patch: Partial<Project>) { const { key: _k, created_at: _c, ...rest } = patch; await this.patch('projects', 'key', key, rest) }

  async listFloors() { return (await this.q(`SELECT * FROM ${this.t('floors')} ORDER BY floor_no DESC, key`)).rows.map(PgHubStore.floor) }
  async getFloor(key: string) { const r = (await this.q(`SELECT * FROM ${this.t('floors')} WHERE key = $1`, [key])).rows[0]; return r ? PgHubStore.floor(r) : null }
  async insertFloor(f: Floor) {
    await this.q(`INSERT INTO ${this.t('floors')} (key, name, floor_no, style, project_key, active, protected) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [f.key, f.name, f.floor_no, f.style, f.project_key, f.active, f.protected])
  }
  async updateFloor(key: string, patch: Partial<Floor>) { const { key: _k, ...rest } = patch; await this.patch('floors', 'key', key, rest) }

  async listAccounts() { return (await this.q(`SELECT * FROM ${this.t('accounts')} ORDER BY id`)).rows.map(PgHubStore.account) }
  async getAccount(id: number) { const r = (await this.q(`SELECT * FROM ${this.t('accounts')} WHERE id = $1`, [id])).rows[0]; return r ? PgHubStore.account(r) : null }
  async getAccountByUsername(u: string) { const r = (await this.q(`SELECT * FROM ${this.t('accounts')} WHERE username = $1`, [u])).rows[0]; return r ? PgHubStore.account(r) : null }
  async insertAccount(a: Omit<Account, 'id' | 'last_login_at'>) {
    const r = await this.q(`INSERT INTO ${this.t('accounts')} (username, nickname, password_hash, is_super, status, source) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [a.username, a.nickname, a.password_hash, a.is_super, a.status, a.source])
    return PgHubStore.account(r.rows[0])
  }
  async updateAccount(id: number, patch: Partial<Account>) { const { id: _i, username: _u, ...rest } = patch; await this.patch('accounts', 'id', id, rest) }

  async insertSession(s: SessionRow) { await this.q(`INSERT INTO ${this.t('sessions')} (token_hash, account_id, expires_at, revoked_at, ip_hash) VALUES ($1,$2,$3,$4,$5)`, [s.token_hash, s.account_id, s.expires_at, s.revoked_at, s.ip_hash]) }
  async getSession(h: string) {
    const r = (await this.q(`SELECT * FROM ${this.t('sessions')} WHERE token_hash = $1`, [h])).rows[0]
    return r ? { token_hash: String(r.token_hash), account_id: Number(r.account_id), expires_at: iso(r.expires_at)!, revoked_at: iso(r.revoked_at), ip_hash: (r.ip_hash as string) ?? null } : null
  }
  async revokeSession(h: string, at: string) { await this.q(`UPDATE ${this.t('sessions')} SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL`, [h, at]) }
  async revokeAccountSessions(id: number, at: string) { await this.q(`UPDATE ${this.t('sessions')} SET revoked_at = $2 WHERE account_id = $1 AND revoked_at IS NULL`, [id, at]) }

  async insertSetupToken(t: SetupTokenRow) { await this.q(`INSERT INTO ${this.t('setup_tokens')} (token_hash, account_id, expires_at, used_at, created_by) VALUES ($1,$2,$3,$4,$5)`, [t.token_hash, t.account_id, t.expires_at, t.used_at, t.created_by]) }
  async consumeSetupToken(h: string, at: string) {
    const r = (await this.q(`UPDATE ${this.t('setup_tokens')} SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING *`, [h, at])).rows[0]
    return r ? { token_hash: String(r.token_hash), account_id: Number(r.account_id), expires_at: iso(r.expires_at)!, used_at: iso(r.used_at), created_by: String(r.created_by) } : null
  }
  async revokeSetupTokens(id: number, at: string) { await this.q(`UPDATE ${this.t('setup_tokens')} SET used_at = $2 WHERE account_id = $1 AND used_at IS NULL`, [id, at]) }

  async getThrottle(k: string) {
    const r = (await this.q(`SELECT * FROM ${this.t('login_throttle')} WHERE key = $1`, [k])).rows[0]
    return r ? { key: String(r.key), fails: Number(r.fails), window_start: iso(r.window_start)!, locked_until: iso(r.locked_until) } : null
  }
  async putThrottle(r: ThrottleRow) {
    await this.q(`INSERT INTO ${this.t('login_throttle')} (key, fails, window_start, locked_until, updated_at) VALUES ($1,$2,$3,$4, now())
      ON CONFLICT (key) DO UPDATE SET fails = EXCLUDED.fails, window_start = EXCLUDED.window_start, locked_until = EXCLUDED.locked_until, updated_at = now()`, [r.key, r.fails, r.window_start, r.locked_until])
  }
  async deleteThrottle(k: string) { await this.q(`DELETE FROM ${this.t('login_throttle')} WHERE key = $1`, [k]) }

  private pairs = async (table: string) => (await this.q(`SELECT account_id, floor_key FROM ${this.t(table)} ORDER BY account_id, floor_key`)).rows.map((r) => ({ account_id: Number(r.account_id), floor_key: String(r.floor_key) })) as Pair[]
  private async setPair(table: string, id: number, fk: string, on: boolean) {
    if (on) await this.q(`INSERT INTO ${this.t(table)} (account_id, floor_key) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, fk])
    else await this.q(`DELETE FROM ${this.t(table)} WHERE account_id = $1 AND floor_key = $2`, [id, fk])
  }
  async listAccess() { return this.pairs('floor_access') }
  async setAccess(id: number, fk: string, allow: boolean) { await this.setPair('floor_access', id, fk, allow) }
  async listDeciders() { return this.pairs('floor_deciders') }
  async setDecider(id: number, fk: string, on: boolean) { await this.setPair('floor_deciders', id, fk, on) }

  async audit(r: AuditRow) { await this.q(`INSERT INTO ${this.t('audit_logs')} (actor, action, target, detail, ip_hash) VALUES ($1,$2,$3,$4,$5)`, [r.actor, r.action, r.target, JSON.stringify(r.detail ?? {}), r.ip_hash]) }
  async listAudit(limit: number) {
    return (await this.q(`SELECT * FROM ${this.t('audit_logs')} ORDER BY id DESC LIMIT $1`, [limit])).rows.map((r) => ({ id: Number(r.id), at: iso(r.at)!, actor: String(r.actor), action: String(r.action), target: (r.target as string) ?? null, detail: (r.detail as Record<string, unknown>) ?? {}, ip_hash: (r.ip_hash as string) ?? null }))
  }
}
