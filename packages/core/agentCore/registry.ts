/**
 * 職位說明書與動作 handler 的登記處（每個 createAgentCore 一份，不是全域，測試互不干擾）。
 */
import type { ActionHandler, ActionLevel, AgentRole } from './types'

const LEVELS = new Set<ActionLevel>(['L0', 'L1', 'L2', 'L3'])

/** 動作名一律小寫英數與底線：紅線、等級、授權分類都用名字精確比對，大小寫或空白不同就會被當成另一個動作 */
export const ACTION_NAME = /^[a-z][a-z0-9_]*$/

export function assertActionName(name: string, where: string): void {
  if (typeof name !== 'string' || !ACTION_NAME.test(name)) throw new Error(`${where}：動作名只能小寫英數與底線（${JSON.stringify(name)}）`)
}

export function validateRole(role: AgentRole): AgentRole {
  if (!/^[a-z][a-z0-9_]*$/.test(role.id)) throw new Error(`agent id 只能小寫英數與底線：${role.id}`)
  if (role.id === 'owner' || role.id === 'system') throw new Error(`agent id 不能叫 ${role.id}`)
  if (!role.flagKey) throw new Error(`agent ${role.id} 缺 flagKey`)
  for (const [name, level] of Object.entries(role.tools)) {
    assertActionName(name, `agent ${role.id} 的工具`)
    if (!LEVELS.has(level)) throw new Error(`agent ${role.id} 的工具 ${name} 等級不對：${level}`)
  }
  for (const name of role.redLines ?? []) assertActionName(name, `agent ${role.id} 的紅線`)
  for (const [name, cap] of Object.entries(role.dailyCaps)) {
    assertActionName(name, `agent ${role.id} 的每日上限`)
    if (!Number.isInteger(cap) || cap < 0) throw new Error(`agent ${role.id} 的每日上限 ${name} 要是非負整數`)
  }
  if (!Number.isFinite(role.budgetMonth) || role.budgetMonth < 0) throw new Error(`agent ${role.id} 的 budgetMonth 要是非負數`)
  return role
}

export class Registry {
  private roles = new Map<string, AgentRole>()
  private actions = new Map<string, ActionHandler<any, any>>()

  defineRole(role: AgentRole): AgentRole {
    validateRole(role)
    this.roles.set(role.id, role)
    return role
  }
  getRole(id: string): AgentRole | undefined {
    return this.roles.get(id)
  }
  allRoles(): AgentRole[] {
    return [...this.roles.values()]
  }
  undefineRole(id: string) {
    this.roles.delete(id)
  }
  registerAction<I = unknown, R = unknown>(name: string, handler: ActionHandler<I, R>): void {
    assertActionName(name, 'registerAction')
    if (typeof handler?.run !== 'function') throw new Error(`registerAction(${name})：要有 run`)
    if (handler.ownerType !== undefined && handler.ownerType !== null && typeof handler.ownerType !== 'string') throw new Error(`registerAction(${name})：ownerType 要是授權種類或 null`)
    this.actions.set(name, handler)
  }
  getAction(name: string): ActionHandler<any, any> | undefined {
    return this.actions.get(name)
  }
  unregisterAction(name: string) {
    this.actions.delete(name)
  }
}
