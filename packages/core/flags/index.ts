/**
 * 開關的唯一讀取端：**查不到列＝關、查失敗＝關**。
 * enabled 與 state 兩欄都看：任何一欄說關就是關（maintenance 也算關）。新開關一律在 migration 或 syncRoles 把那一列插進每個環境。
 */
import type { FlagRow, Store } from '../store/types'

export function isFlagRowOn(row: FlagRow | null | undefined): boolean {
  if (!row) return false
  return !!row.enabled && (row.state == null || row.state === 'on')
}

export async function featureFlagOn(store: Pick<Store, 'getFlag'>, key: string): Promise<boolean> {
  try {
    return isFlagRowOn(await store.getFlag(key))
  } catch {
    return false
  }
}

/** 排程被開關擋下時統一回這個，一眼看得出是關著、不是壞了 */
export function flagOffResponse(flag: string) {
  return { skipped: 'flag off', flag }
}

/** 每位員工「已做」告知的開關 key（查不到＝關，syncRoles 會補列、預設開） */
export const agentNotifyFlagKey = (agentId: string) => `agent_notify_${agentId}`
