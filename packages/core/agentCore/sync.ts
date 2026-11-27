/**
 * 把程式碼裡的職位說明書鏡射進 aiteam.agent_roles，順便把開關補齊（沒有列的才插；已有的列不動）：
 *   每位員工的總開關（照 enabledByDefault）、每位員工的「已做」告知開關（預設開）、專案 flags。
 * 同一個 flagKey 被好幾個員工共用時，只要有一個 enabledByDefault 就插開。
 * 資料庫走注入的 Store；pg／Supabase 實作是 K2。
 */
import { agentNotifyFlagKey } from '../flags'
import type { ResolvedProject } from '../project'
import type { RoleRow, Store } from '../store/types'
import type { AgentRole } from './types'

export interface SyncReport {
  roles: number
  flagsInserted: string[]
  flagsKept: string[]
}

export function roleRow(r: AgentRole, project: ResolvedProject, syncedAt = new Date().toISOString()): RoleRow {
  return {
    id: r.id,
    title: r.title,
    department: r.department,
    reports_to: r.reportsTo,
    duties: r.duties.join('\n'),
    kpis: r.kpis,
    schedule: r.schedule.join('\n'),
    reads: r.reads,
    tools: r.tools,
    daily_caps: r.dailyCaps,
    budget_month: r.budgetMonth,
    red_lines: [...new Set([...project.redLines, ...(r.redLines ?? [])])],
    flag_key: r.flagKey,
    enabled_by_default: r.enabledByDefault,
    stage: r.stage,
    notes: r.notes ?? null,
    tool_labels: Object.fromEntries(Object.keys(r.tools).map((k) => [k, project.toolLabels[k] ?? k])),
    synced_at: syncedAt,
  }
}

export function flagDefaults(roles: AgentRole[], project: ResolvedProject): Map<string, boolean> {
  const m = new Map<string, boolean>()
  for (const r of roles) m.set(r.flagKey, (m.get(r.flagKey) ?? false) || r.enabledByDefault)
  for (const r of roles) m.set(agentNotifyFlagKey(r.id), true)
  for (const f of project.flags) m.set(f.key, (m.get(f.key) ?? false) || f.enabledByDefault)
  return m
}

export async function syncRoles(store: Store, roles: AgentRole[], project: ResolvedProject, now: () => Date = () => new Date()): Promise<SyncReport> {
  const at = now().toISOString()
  for (const r of roles) await store.upsertRole(roleRow(r, project, at))
  const inserted: string[] = []
  const kept: string[] = []
  for (const [key, on] of flagDefaults(roles, project)) {
    const did = await store.insertFlagIfMissing({ key, enabled: on, state: on ? 'on' : 'off' })
    ;(did ? inserted : kept).push(key)
  }
  return { roles: roles.length, flagsInserted: inserted, flagsKept: kept }
}
