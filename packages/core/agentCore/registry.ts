/**
 * 職位說明書與動作 handler 的登記處（每個 createAgentCore 一份，不是全域，測試互不干擾）。
 */
import type { ActionHandler, ActionLevel, AgentRole } from './types'
import { getLocale, tr, type Locale } from '../i18n'
import { M } from './messages'

const LEVELS = new Set<ActionLevel>(['L0', 'L1', 'L2', 'L3'])

/** 動作名一律小寫英數與底線：紅線、等級、授權分類都用名字精確比對，大小寫或空白不同就會被當成另一個動作 */
export const ACTION_NAME = /^[a-z][a-z0-9_]*$/

export function assertActionName(name: string, where: string, locale: Locale = getLocale()): void {
  if (typeof name !== 'string' || !ACTION_NAME.test(name)) throw new Error(tr(M, locale)('badActionName', { where, name: JSON.stringify(name) }))
}

export function validateRole(role: AgentRole, locale: Locale = getLocale()): AgentRole {
  const t = tr(M, locale)
  if (!/^[a-z][a-z0-9_]*$/.test(role.id)) throw new Error(t('badAgentId', { id: role.id }))
  if (role.id === 'owner' || role.id === 'system') throw new Error(t('reservedAgentId', { id: role.id }))
  if (!role.flagKey) throw new Error(t('noFlagKey', { id: role.id }))
  for (const [name, level] of Object.entries(role.tools)) {
    assertActionName(name, t('whereTools', { id: role.id }), locale)
    if (!LEVELS.has(level)) throw new Error(t('badLevel', { id: role.id, name, level }))
  }
  for (const name of role.redLines ?? []) assertActionName(name, t('whereRedLines', { id: role.id }), locale)
  for (const [name, cap] of Object.entries(role.dailyCaps)) {
    assertActionName(name, t('whereCaps', { id: role.id }), locale)
    if (!Number.isInteger(cap) || cap < 0) throw new Error(t('badCap', { id: role.id, name }))
  }
  if (!Number.isFinite(role.budgetMonth) || role.budgetMonth < 0) throw new Error(t('badBudget', { id: role.id }))
  return role
}

export class Registry {
  private roles = new Map<string, AgentRole>()
  private actions = new Map<string, ActionHandler<any, any>>()
  /** 錯誤訊息用的語言（createAgentCore 會設成專案語言） */
  locale: Locale = getLocale()

  defineRole(role: AgentRole): AgentRole {
    validateRole(role, this.locale)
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
    assertActionName(name, 'registerAction', this.locale)
    if (typeof handler?.run !== 'function') throw new Error(tr(M, this.locale)('needRun', { name }))
    if (handler.ownerType !== undefined && handler.ownerType !== null && typeof handler.ownerType !== 'string') throw new Error(tr(M, this.locale)('badOwnerType', { name }))
    this.actions.set(name, handler)
  }
  getAction(name: string): ActionHandler<any, any> | undefined {
    return this.actions.get(name)
  }
  unregisterAction(name: string) {
    this.actions.delete(name)
  }
}
