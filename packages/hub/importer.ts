/**
 * 匯入工具：從「原本放樓層的那個專案」讀現有樓層與要帶過來的帳號，產生 hub 的匯入檔（JSON）。
 *
 * 讀的那一邊**只讀**：整段在 `BEGIN READ ONLY` 交易裡、最後 ROLLBACK；密碼雜湊一律不讀、不搬。
 * 匯入 hub 時帳號一律沒有密碼，每人產生一次性設定連結（自己設新密碼）。
 *
 * 來源的表名、要帶的帳號、決定人都在設定檔（範例 packages/hub/deploy/import.config.example.json），
 * 帳號名單從環境變數來，模組裡不寫任何專案的帳號。
 */
import pg from 'pg'
import type { Hub } from './service'
import { KEY_RE, USERNAME_RE, normalizeUsername } from './rules'
import { getLocale, tr, type Locale } from '../core/i18n'
import { HUB_DEV, HUB_IMPORT } from './messages'

export interface ImportConfig {
  /** 讀來源資料庫的環境變數名（連線字串不寫進檔案） */
  sourceDatabaseUrlEnv: string
  floorsTable: string
  accessTable: string
  accountsTable: string
  rolesTable: string
  /** 視為 hub 超管的來源角色名 */
  superRoles: string[]
  /** 要帶過來的帳號（環境變數名，逗號分隔的帳號） */
  accountsEnv: string
  /** 每一層的決定人：{ 樓層代號或 "*": 環境變數名 } */
  decidersEnv: Record<string, string>
  /** 不能停用的樓層（主專案那層）：環境變數名，逗號分隔的樓層代號 */
  protectedFloorsEnv: string
  /** 樓層的資料端點：{ 樓層代號: 環境變數名 }（沒有就之後專案登記時補） */
  endpointEnv?: Record<string, string>
}

export interface ImportFile {
  version: 1
  generated_at: string
  floors: { key: string; name: string; floor_no: number; style: string; project_key: string | null; active: boolean; protected: boolean }[]
  projects: { key: string; name: string; endpoint: string | null }[]
  accounts: { username: string; nickname: string | null; is_super: boolean; floors: string[] }[]
  deciders: Record<string, string[]>
  notes: string[]
}

const TABLE_RE = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/
const list = (v: string | undefined) => (v ?? '').split(',').map(normalizeUsername).filter(Boolean)

export interface SourceRows {
  floors: Record<string, unknown>[]
  accounts: Record<string, unknown>[]
  access: Record<string, unknown>[]
}

/** 純函式：來源列 → 匯入檔（測試直接打） */
export function buildImportFile(rows: SourceRows, cfg: ImportConfig, env: Record<string, string | undefined>, now = new Date(), locale: Locale = 'zh-TW'): ImportFile {
  const t = tr(HUB_IMPORT, locale)
  const notes: string[] = []
  const wanted = list(env[cfg.accountsEnv])
  const floors = rows.floors
    .filter((f) => KEY_RE.test(String(f.key)))
    .map((f) => ({
      key: String(f.key), name: String(f.name).slice(0, 30), floor_no: Number(f.floor_no), style: String(f.style || 'loft'),
      project_key: f.project_key ? String(f.project_key) : null, active: f.active !== false, protected: list(env[cfg.protectedFloorsEnv]).includes(String(f.key)),
    }))
  const projects = [...new Set(floors.map((f) => f.project_key).filter((k): k is string => !!k))].map((key) => {
    const fl = floors.find((f) => f.project_key === key)!
    const envName = cfg.endpointEnv?.[fl.key]
    return { key, name: fl.name, endpoint: envName ? env[envName] || null : null }
  })
  const byId = new Map<string, string>()
  const accounts: ImportFile['accounts'] = []
  for (const u of wanted) {
    const a = rows.accounts.find((r) => normalizeUsername(r.username) === u)
    if (!a) { notes.push(t('noSourceAccount', { u })); continue }
    if (!USERNAME_RE.test(u)) { notes.push(t('usernameRejected', { u })); continue }
    if (a.status && a.status !== 'active') { notes.push(t('sourceInactive', { u })) }
    byId.set(String(a.id), u)
    accounts.push({ username: u, nickname: a.nickname ? String(a.nickname).slice(0, 30) : null, is_super: cfg.superRoles.includes(String(a.role ?? '')), floors: [] })
  }
  for (const r of rows.access) {
    const u = byId.get(String(r.admin_id ?? r.account_id))
    const acc = accounts.find((a) => a.username === u)
    if (acc && floors.some((f) => f.key === String(r.floor_key))) acc.floors.push(String(r.floor_key))
  }
  const deciders: Record<string, string[]> = {}
  for (const [fk, envName] of Object.entries(cfg.decidersEnv)) {
    const targets = fk === '*' ? floors.filter((f) => f.project_key).map((f) => f.key) : [fk]
    for (const t of targets) {
      const us = list(env[envName]).filter((u) => accounts.some((a) => a.username === u))
      if (us.length) deciders[t] = [...new Set([...(deciders[t] ?? []), ...us])]
    }
  }
  if (!wanted.length) notes.push(t('noAccounts', { env: cfg.accountsEnv }))
  return { version: 1, generated_at: now.toISOString(), floors, projects, accounts, deciders, notes }
}

/** 讀來源（只讀交易，結束一律 ROLLBACK） */
export async function readSource(cfg: ImportConfig, env: Record<string, string | undefined> = process.env): Promise<SourceRows> {
  for (const t of [cfg.floorsTable, cfg.accessTable, cfg.accountsTable, cfg.rolesTable]) if (!TABLE_RE.test(t)) throw new Error(tr(HUB_DEV, getLocale(env))('tableBad', { t }))
  const url = env[cfg.sourceDatabaseUrlEnv]
  if (!url) throw new Error(tr(HUB_DEV, getLocale(env))('needSourceUrl', { env: cfg.sourceDatabaseUrlEnv }))
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query('BEGIN READ ONLY')
    const floors = (await client.query(`SELECT key, name, floor_no, style, project_key, active FROM ${cfg.floorsTable}`)).rows
    const users = list(env[cfg.accountsEnv])
    // 只挑名單上的帳號、只拿 id／帳號／暱稱／狀態／角色名；密碼雜湊不讀
    const accounts = users.length
      ? (await client.query(`SELECT a.id, a.username, a.nickname, a.status, r.name AS role FROM ${cfg.accountsTable} a LEFT JOIN ${cfg.rolesTable} r ON r.id = a.role_id WHERE lower(a.username) = ANY($1::text[])`, [users])).rows
      : []
    const access = accounts.length ? (await client.query(`SELECT admin_id, floor_key FROM ${cfg.accessTable} WHERE admin_id = ANY($1::bigint[])`, [accounts.map((a) => a.id)])).rows : []
    return { floors, accounts, access }
  } finally {
    await client.query('ROLLBACK').catch(() => {})
    await client.end()
  }
}

/** 把匯入檔寫進 hub（--apply 才呼叫）。帳號沒有密碼，回每人的一次性設定連結（只顯示這一次） */
export async function applyImport(hub: Hub, file: ImportFile, by = 'system:import', locale: Locale = 'zh-TW') {
  const t = tr(HUB_IMPORT, locale)
  const store = hub.store
  const out = { projects: [] as string[], floors: [] as string[], accounts: [] as { username: string; setup_url: string | null; setup_token: string; expires_at: string }[], skipped: [] as string[], floor_secrets: {} as Record<string, string> }
  for (const p of file.projects) {
    if (await store.getProject(p.key)) { out.skipped.push(t('projectExists', { k: p.key })); continue }
    // 產生那個專案自己的樓層金鑰（只回這一次）；樓層在下面照匯入檔建
    out.floor_secrets[p.key] = await hub.addProject({ key: p.key, name: p.name, endpoint: p.endpoint, source: 'import' })
    out.projects.push(p.key)
  }
  for (const f of [...file.floors].sort((a, b) => b.floor_no - a.floor_no)) {
    if (await store.getFloor(f.key)) { out.skipped.push(t('floorExists', { k: f.key })); continue }
    await store.insertFloor(f)
    out.floors.push(f.key)
  }
  for (const a of file.accounts) {
    let acc = await store.getAccountByUsername(a.username)
    if (acc) out.skipped.push(t('accountExists', { k: a.username }))
    else acc = await store.insertAccount({ username: a.username, nickname: a.nickname, password_hash: null, is_super: a.is_super, status: 'active', source: 'import' })
    for (const fk of a.floors) if (await store.getFloor(fk)) await store.setAccess(acc.id, fk, true)
    if (!acc.password_hash) {
      const link = await hub.createSetupLink(acc.id, by)
      out.accounts.push({ username: a.username, setup_url: link.url, setup_token: link.token, expires_at: link.expiresAt })
    }
  }
  for (const [fk, users] of Object.entries(file.deciders)) {
    for (const u of users) {
      const acc = await store.getAccountByUsername(u)
      if (!acc || !(await store.getFloor(fk))) continue
      await store.setAccess(acc.id, fk, true)
      await store.setDecider(acc.id, fk, true)
    }
  }
  await store.audit({ actor: by, action: '匯入樓層與帳號', target: null, detail: { projects: out.projects, floors: out.floors, accounts: out.accounts.map((a) => a.username) }, ip_hash: null })
  return out
}

