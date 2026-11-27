/**
 * agents:sync：把專案 agents/ 底下的職位說明書（程式碼）鏡射進 aiteam.agent_roles、補開關列。
 *
 *   npx tsx scripts/agents-sync.ts          （範本 templates/scripts/agents-sync.ts，專案自己接連線）
 *
 * agents/<id>.ts 一個員工一支，`export default defineRole({...})` 或 `export const role = {...}`；底線開頭的檔（_common.ts）與 index.ts 不讀。
 * 每個環境各跑一次（資料庫連線由專案注入）。改了職位說明書、加了員工都要跑。
 */
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ResolvedProject } from '../project'
import type { Store } from '../store/types'
import { validateRole } from './registry'
import { syncRoles, type SyncReport } from './sync'
import type { AgentRole } from './types'
import { getLocale, tr, type Locale } from '../i18n'
import { M } from './messages'

/** 職位說明書的寫法糖（型別檢查用，回原物件） */
export const defineRole = (r: AgentRole): AgentRole => r

export async function loadRolesFromDir(dir: string, locale: Locale = getLocale()): Promise<AgentRole[]> {
  const t = tr(M, locale)
  const files = readdirSync(dir).filter((f) => /\.(ts|mts|js|mjs)$/.test(f) && !f.startsWith('_') && !/^index\./.test(f) && !f.endsWith('.d.ts') && !/\.test\./.test(f)).sort()
  const roles: AgentRole[] = []
  for (const f of files) {
    const mod = (await import(pathToFileURL(resolve(join(dir, f))).href)) as { default?: AgentRole; role?: AgentRole }
    const r = mod.default ?? mod.role
    if (!r || typeof r !== 'object' || !('id' in r)) throw new Error(t('noDefaultRole', { f }))
    roles.push(validateRole(r, locale))
  }
  const seen = new Set<string>()
  for (const r of roles) {
    if (seen.has(r.id)) throw new Error(t('dupAgentId', { id: r.id }))
    seen.add(r.id)
  }
  return roles
}

export async function agentsSync(o: { store: Store; project: ResolvedProject; roles?: AgentRole[]; dir?: string }): Promise<SyncReport & { ids: string[] }> {
  const roles = o.roles ?? (o.dir ? await loadRolesFromDir(o.dir, o.project.locale) : [])
  if (!roles.length) throw new Error(tr(M, o.project.locale)('noRolesToSync'))
  for (const r of roles) validateRole(r, o.project.locale)
  const rep = await syncRoles(o.store, roles, o.project)
  return { ...rep, ids: roles.map((r) => r.id) }
}
