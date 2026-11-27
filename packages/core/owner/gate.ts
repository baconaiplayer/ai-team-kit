/**
 * 老闆待確認的門：能進待確認的只有五種授權（花錢、刪資料、權限帳號、客人權益、對外公開）＋專案明列的種類。
 * 其他一律不建待確認，由團隊自己處理（自己做得到就做、別人做得到就派、都不行請技術長補工具、只是資訊就結案）。
 *
 * 動作屬於哪一種：專案 actionOwnerTypes → 核心 CORE_ACTION_OWNER_TYPE → handler 的 costs（spend）／ownerType；
 * 都不屬於時才看員工自己標的 input.decision.type（只會更保守，不能把退款改標成別的種類）。
 * 純函式。
 */
import type { ResolvedProject } from '../project'
import { CORE_OWNER_TYPES, type DecisionMeta, type DecisionType } from './text'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export type ActionLevelLike = 'L0' | 'L1' | 'L2' | 'L3'
export type OwnerTypeResolver = DecisionType | ((input: Record<string, unknown>) => DecisionType | null)

/** 這個專案能進待確認的種類 */
export function ownerTypesOf(project?: Pick<ResolvedProject, 'ownerTypesExtra'>): readonly string[] {
  return [...CORE_OWNER_TYPES, ...(project?.ownerTypesExtra ?? [])]
}

export function isOwnerType(t: unknown, project?: Pick<ResolvedProject, 'ownerTypesExtra'>): t is DecisionType {
  return typeof t === 'string' && ownerTypesOf(project).includes(t)
}

/** 核心內建的分類：收件匣的 escalate_to_owner 看 decision.type → reason → 後續動作 */
export const CORE_ACTION_OWNER_TYPE: Record<string, OwnerTypeResolver> = {
  // 花錢
  request_budget: 'spend', grant_budget: 'spend', raise_ai_cap: 'spend',
  // 刪資料
  delete_record: 'delete',
  // 權限（升一級＝放權，內部稽核送老闆）
  promote_level: 'permission',
  // 客人的錢或權益
  refund: 'customer_rights', compensate: 'customer_rights',
}

function resolverFor(action: string, project?: Pick<ResolvedProject, 'actionOwnerTypes'>): OwnerTypeResolver | undefined {
  const own = project?.actionOwnerTypes
  if (own && Object.prototype.hasOwnProperty.call(own, action)) return own[action]
  return Object.prototype.hasOwnProperty.call(CORE_ACTION_OWNER_TYPE, action) ? CORE_ACTION_OWNER_TYPE[action] : undefined
}

/** handler 上跟授權分類有關的兩欄（registerAction 登記的） */
export interface OwnerHint {
  ownerType?: DecisionType | null
  costs?: boolean
}
export type HandlerLookup = (action: string) => OwnerHint | undefined

/** 這個動作有沒有「宣告」過屬不屬於五種：專案或核心分類有列、handler 寫了 ownerType（含 null）、或標了 costs */
export function ownerTypeDeclared(action: string, hint: OwnerHint | undefined, project?: Pick<ResolvedProject, 'actionOwnerTypes'>): boolean {
  return !!resolverFor(action, project) || !!hint?.costs || hint?.ownerType !== undefined
}

/** 動作本身（不看員工怎麼寫）屬於哪一種：專案分類 → 核心分類 → costs（一律 spend）→ handler.ownerType */
function staticOwnerType(action: string, input: Record<string, unknown>, project: Pick<ResolvedProject, 'actionOwnerTypes' | 'ownerTypesExtra'> | undefined, hint: OwnerHint | undefined): DecisionType | null {
  const v = resolverFor(action, project)
  if (v) {
    const t = typeof v === 'function' ? v(input) : v
    if (isOwnerType(t, project)) return t
  }
  if (hint?.costs) return 'spend'
  return isOwnerType(hint?.ownerType, project) ? hint!.ownerType! : null
}

/**
 * 這個動作（這份 input）屬於哪一種要老闆授權的事；不屬於回 null。
 * 動作本身的分類優先（員工在 input.decision.type 寫別的種類改不掉）；動作本身不屬於時，員工自己標了種類才算（只會更保守）。
 * escalate_to_owner：有後續動作就看後續動作的分類，再看員工寫的 decision.type／reason。
 */
export function ownerTypeOf(
  action: string,
  input: Record<string, unknown> = {},
  project?: Pick<ResolvedProject, 'actionOwnerTypes' | 'ownerTypesExtra'>,
  handlerOf?: HandlerLookup,
): DecisionType | null {
  const given = (input.decision as { type?: unknown } | undefined)?.type
  if (action === 'escalate_to_owner') {
    const f = input.followup as { action?: unknown; input?: unknown } | undefined
    if (f && typeof f.action === 'string' && f.action !== 'escalate_to_owner') {
      const t = ownerTypeOf(f.action, (f.input as Record<string, unknown>) ?? {}, project, handlerOf)
      if (t) return t
    }
    if (isOwnerType(given, project)) return given
    if (isOwnerType(input.reason, project)) return input.reason
    return null
  }
  const fixed = staticOwnerType(action, input, project, handlerOf?.(action))
  if (fixed) return fixed
  return isOwnerType(given, project) ? given : null
}

export type EscalationRoute =
  | { route: 'owner'; type: DecisionType }
  | { route: 'run' }
  | { route: 'delegate' }
  | { route: 'close' }
  | { route: 'manual'; type: DecisionType }

/** 送老闆前分流（收件匣 escalate 用）。followupLevel＝後續動作在這個員工的生效等級 */
export function escalationRoute(
  p: { decisionType?: unknown; reason?: unknown; followupAction?: string | null; followupInput?: Record<string, unknown>; followupLevel?: ActionLevelLike },
  project?: Pick<ResolvedProject, 'actionOwnerTypes' | 'ownerTypesExtra'>,
  handlerOf?: HandlerLookup,
): EscalationRoute {
  // 後續動作本身的分類優先：員工標的種類改不掉它
  const type =
    (p.followupAction ? ownerTypeOf(p.followupAction, p.followupInput ?? {}, project, handlerOf) : null) ??
    (isOwnerType(p.decisionType, project) ? p.decisionType : null) ??
    (isOwnerType(p.reason, project) ? p.reason : null)
  if (!p.followupAction) return type ? { route: 'manual', type } : { route: 'close' }
  if (type) return { route: 'owner', type }
  if (p.followupLevel === 'L2' || p.followupLevel === 'L3') return { route: 'run' }
  return { route: 'delegate' }
}

/** 白話三段補不出來時的通用版（一定過 validateDecisionMeta） */
export function fallbackDecision(type: DecisionType, roleTitle: string, actionLabel: string, summary: string, locale: Locale = 'zh-TW'): DecisionMeta {
  const t = tr(M, locale)
  const s = String(summary ?? '').replace(/\s+/g, ' ').trim()
  return {
    type,
    title: t('fbTitle', { role: roleTitle, label: actionLabel }).slice(0, 120),
    why: t('fbWhy', { role: roleTitle, s: s || actionLabel }).slice(0, 600),
    effect: t('fbEffect', { role: roleTitle, label: actionLabel }),
    scope: t('fbScope', { s: s.slice(0, 60) || actionLabel }),
    revertible: false,
  }
}
