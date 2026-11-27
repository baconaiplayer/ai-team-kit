/**
 * 同一套測試跑兩種 Store：記憶體版一定跑；KIT_TEST_PG_URL 有設才跑 Postgres 版（沒設就 skip）。
 *
 * Postgres 版：每個測試檔在那個資料庫建一個臨時 schema kit_test_<隨機>、套 migrations、每個測試前清空，
 * 檔案跑完 DROP SCHEMA … CASCADE（不留東西）。連線字串只從環境變數來，不寫進任何檔案。
 */
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe } from 'vitest'
import { applyMigrations } from '../../packages/core/store/migrate'
import { KIT_PG_TYPES, PgStore } from '../../packages/core/store/pg'
import { MemoryStore } from '../../packages/core/store/memory'
import type { ActionLevel } from '../../packages/core/agentCore/types'
import type { ActionLogRow, ActionRow, BudgetRow, FlagRow, RoleRow, Store } from '../../packages/core/store/types'

export const PG_URL = process.env.KIT_TEST_PG_URL ?? ''

export type StoreKind = 'memory' | 'pg'

export interface Harness {
  kind: StoreKind
  store: Store
  /** 測試換時鐘時：記憶體版的 created_at 也跟著走（Postgres 版用 now()，測試不要依賴 created_at 的絕對值） */
  setClock(fn: () => Date): void
  setFlag(key: string, enabled: boolean, state?: string | null): Promise<void>
  clearFlags(): Promise<void>
  setLevelOverride(agentId: string, action: string, level: ActionLevel): Promise<void>
  /** 外鍵要的員工列（tasks.assignee、actions.agent_id 都指向 agent_roles） */
  ensureRoleRows(ids: string[]): Promise<void>
  count(t: 'approvals' | 'tasks' | 'actions' | 'logs'): Promise<number>
  actions(): Promise<ActionRow[]>
  logs(): Promise<(ActionLogRow & { id: number })[]>
  budgets(): Promise<BudgetRow[]>
  flag(key: string): Promise<FlagRow | null>
  role(id: string): Promise<RoleRow | null>
  /** 直接改任務的 payload.dev 時間（測卡住、過期）；兩邊都能用 */
  patchTaskRaw(id: string, patch: Record<string, unknown>): Promise<void>
}

const minimalRole = (id: string): RoleRow => ({
  id, title: id, department: '測試', reports_to: 'owner', duties: '', kpis: [], schedule: '', reads: [], tools: {}, daily_caps: {}, budget_month: 0,
  red_lines: [], flag_key: `agent_${id}`, enabled_by_default: true, stage: 'live', notes: null, tool_labels: {}, synced_at: new Date().toISOString(),
})

const TABLE = { approvals: 'agent_approvals', tasks: 'agent_tasks', actions: 'agent_actions', logs: 'action_logs' } as const

export function memoryHarness(): Harness {
  const store = new MemoryStore()
  return {
    kind: 'memory',
    store,
    setClock: (fn) => { store.clock = fn },
    setFlag: async (k, e, s) => store.setFlag(k, e, s === undefined ? (e ? 'on' : 'off') : s),
    clearFlags: async () => store.flags.clear(),
    setLevelOverride: async (a, act, l) => store.setLevelOverride(a, act, l, 'test'),
    ensureRoleRows: async (ids) => { for (const id of ids) if (!store.roles.has(id)) store.roles.set(id, minimalRole(id)) },
    count: async (t) => (t === 'logs' ? store.logs.length : store[t].size),
    actions: async () => [...store.actions.values()].sort((a, b) => a.id - b.id),
    logs: async () => [...store.logs],
    budgets: async () => [...store.budgets.values()],
    flag: async (k) => store.flags.get(k) ?? null,
    role: async (id) => store.roles.get(id) ?? null,
    patchTaskRaw: async (id, patch) => { await store.updateTask(id, patch) },
  }
}

class PgSchema {
  admin: pg.Pool
  schema = `kit_test_${randomBytes(5).toString('hex')}`
  store!: PgStore
  constructor(url: string | pg.Pool) {
    this.admin = typeof url === 'string' ? new pg.Pool({ connectionString: url, max: 3, types: KIT_PG_TYPES }) : url
  }
  async create() {
    const c = await this.admin.connect()
    try {
      await applyMigrations({ client: c, schema: this.schema })
    } finally {
      c.release()
    }
    this.store = new PgStore({ pool: this.admin, schema: this.schema })
  }
  async reset() {
    const s = `"${this.schema}"`
    const r = await this.admin.query(`SELECT tablename FROM pg_tables WHERE schemaname = $1 AND tablename <> '_kit_migrations'`, [this.schema])
    const list = r.rows.map((x) => `${s}.${x.tablename}`).join(', ')
    if (list) await this.admin.query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`)
  }
  async drop() {
    try {
      await this.admin.query(`DROP SCHEMA IF EXISTS "${this.schema}" CASCADE`)
    } finally {
      await this.admin.end()
    }
  }
  harness(): Harness {
    const store = this.store
    const t = (n: string) => store.t(n)
    return {
      kind: 'pg',
      store,
      setClock: () => {},
      setFlag: async (k, e, s) => {
        const state = s === undefined || s === null ? (e ? 'on' : 'off') : s
        // 照真實寫法一次寫兩欄；觸發器照規則補齊（例：enabled true＋maintenance → 算關）
        await store.q(`INSERT INTO ${t('feature_flags')} (key, enabled, state) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET enabled = EXCLUDED.enabled, state = EXCLUDED.state`, [k, e, state])
      },
      clearFlags: async () => { await store.q(`DELETE FROM ${t('feature_flags')}`) },
      setLevelOverride: async (a, act, l) => {
        await store.q(`INSERT INTO ${t('agent_level_overrides')} (agent_id, action, level, changed_by) VALUES ($1,$2,$3,'test') ON CONFLICT (agent_id, action) DO UPDATE SET level = EXCLUDED.level`, [a, act, l])
      },
      ensureRoleRows: async (ids) => {
        for (const id of ids) {
          const r = minimalRole(id)
          await store.q(`INSERT INTO ${t('agent_roles')} (id, title, department, flag_key) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`, [r.id, r.title, r.department, r.flag_key])
        }
      },
      count: async (k) => Number((await store.q<{ n: number }>(`SELECT count(*)::int AS n FROM ${t(TABLE[k])}`))[0].n),
      actions: async () => store.q<ActionRow>(`SELECT * FROM ${t('agent_actions')} ORDER BY id`),
      logs: async () => store.q<ActionLogRow & { id: number }>(`SELECT * FROM ${t('action_logs')} ORDER BY id`),
      budgets: async () => store.q<BudgetRow>(`SELECT agent_id, month, budget, spent, wishlist FROM ${t('agent_budgets')} ORDER BY id`),
      flag: async (k) => store.getFlag(k),
      role: async (id) => (await store.q<RoleRow>(`SELECT * FROM ${t('agent_roles')} WHERE id = $1`, [id]))[0] ?? null,
      patchTaskRaw: async (id, patch) => { await store.updateTask(id, patch as never) },
    }
  }
}

/**
 * 在每種 Store 底下跑同一組 describe：
 *   forEachStore((make) => { it('…', async () => { const h = await make(); … }) })
 */
export function forEachStore(fn: (make: () => Promise<Harness>, kind: StoreKind) => void) {
  describe('[memory]', () => fn(async () => memoryHarness(), 'memory'))
  // KIT_TEST_PGLITE=1：同一套 Postgres 測試對內建資料庫（PGlite）跑一次
  if (process.env.KIT_TEST_PGLITE) {
    describe('[pglite]', () => {
      let db: PgSchema
      beforeAll(async () => {
        const { PGlite } = await import('@electric-sql/pglite')
        const { pglitePool } = await import('../../packages/core/store/pglite')
        const lite = new PGlite()
        await lite.waitReady
        db = new PgSchema(pglitePool(lite))
        await db.create()
      }, 120_000)
      afterAll(async () => { await db.drop() }, 60_000)
      fn(async () => {
        await db.reset()
        return db.harness()
      }, 'pg')
    })
  }
  if (!PG_URL) {
    describe.skip('[pg]（沒設 KIT_TEST_PG_URL，略過）', () => fn(async () => memoryHarness(), 'pg'))
    return
  }
  describe('[pg]', () => {
    const db = new PgSchema(PG_URL)
    beforeAll(async () => { await db.create() }, 60_000)
    afterAll(async () => { await db.drop() }, 60_000)
    fn(async () => {
      await db.reset()
      return db.harness()
    }, 'pg')
  })
}
