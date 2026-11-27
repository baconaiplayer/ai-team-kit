/**
 * 待確認的「白話三段」：每一件送到決定人面前的事一定要有
 *   title  要做什麼（一句白話）｜why 為什麼要做｜effect 同意後會發生什麼
 * 另附影響範圍（scope）與可否撤回（revertible）。缺任何一段、或只有代號的，不准進待確認（退回員工重寫）。
 * 純函式。
 */
import { tr, type Locale } from '../i18n'
import { M } from './messages'

/** 核心的五種授權（專案改不掉，只能用 defineProject({ ownerTypesExtra }) 加） */
export const CORE_OWNER_TYPES = ['spend', 'delete', 'permission', 'customer_rights', 'publish'] as const
export type CoreOwnerType = (typeof CORE_OWNER_TYPES)[number]
/** 專案加的種類是字串（例：'balance'） */
export type DecisionType = CoreOwnerType | (string & {})

export const CORE_OWNER_TYPE_LABEL: Record<CoreOwnerType, string> = {
  spend: '花錢',
  delete: '刪資料',
  permission: '權限帳號',
  customer_rights: '客人權益',
  publish: '對外公開',
}

export const CORE_OWNER_TYPE_LABEL_EN: Record<CoreOwnerType, string> = {
  spend: 'spending money',
  delete: 'deleting data',
  permission: 'permissions & accounts',
  customer_rights: "customers' rights",
  publish: 'publishing externally',
}

/** 授權種類的名稱（專案加的種類沒有翻譯就回原字） */
export function ownerTypeLabel(type: string, locale: Locale = 'zh-TW'): string {
  const m: Record<string, string> = locale === 'en' ? CORE_OWNER_TYPE_LABEL_EN : CORE_OWNER_TYPE_LABEL
  return m[type] ?? type
}

export interface DecisionMeta {
  type: DecisionType
  title: string
  why: string
  effect: string
  scope: string
  revertible: boolean
  revertNote?: string
}

const CODE_ONLY = /^[a-z0-9_\-\s.:]+$/i
const MIN_LEN = 6

/** 一段話夠不夠白話：有字、不是代號、至少 6 個字、含中文（en：含中文，或至少兩個英文字、不是單一代號） */
export function isPlainText(s: unknown, locale: Locale = 'zh-TW'): boolean {
  if (typeof s !== 'string') return false
  const t = s.trim()
  if (t.length < MIN_LEN) return false
  if (/[一-鿿]/.test(t)) return !CODE_ONLY.test(t)
  if (locale !== 'en') return false
  // 英文：單一個代號（snake_case、kebab、a.b:c）不算；要有至少兩個由字母組成的字
  if (/^[\w\-.:]+$/.test(t)) return false
  return (t.match(/[a-z]{2,}/gi) ?? []).length >= 2
}

/**
 * allowedTypes：這個專案能進待確認的種類（核心五種＋專案加的）。type 不在裡面的照樣驗三段，但 type 記成 'other'，
 * 呼叫端（gate）會因為 'other' 不是授權種類而不建待確認。
 */
export function validateDecisionMeta(
  m: Partial<DecisionMeta> | null | undefined,
  allowedTypes: readonly string[] = CORE_OWNER_TYPES,
  locale: Locale = 'zh-TW',
): { ok: true; meta: DecisionMeta } | { ok: false; missing: string[] } {
  const t = tr(M, locale)
  const miss: string[] = []
  if (!m || typeof m !== 'object') return { ok: false, missing: [t('missTitle'), t('missWhy'), t('missEffect'), t('missScope')] }
  if (!isPlainText(m.title, locale)) miss.push(t('missTitle'))
  if (!isPlainText(m.why, locale)) miss.push(t('missWhy'))
  if (!isPlainText(m.effect, locale)) miss.push(t('missEffect'))
  if (!isPlainText(m.scope, locale)) miss.push(t('missScope'))
  if (typeof m.revertible !== 'boolean') miss.push(t('missRevertible'))
  if (miss.length) return { ok: false, missing: miss }
  const type = typeof m.type === 'string' && allowedTypes.includes(m.type) ? m.type : 'other'
  return {
    ok: true,
    meta: {
      type,
      title: m.title!.trim().slice(0, 120),
      why: m.why!.trim().slice(0, 600),
      effect: m.effect!.trim().slice(0, 600),
      scope: m.scope!.trim().slice(0, 300),
      revertible: m.revertible as boolean,
      ...(m.revertNote ? { revertNote: String(m.revertNote).trim().slice(0, 200) } : {}),
    },
  }
}

export function reviseMessage(missing: string[], locale: Locale = 'zh-TW'): string {
  return tr(M, locale)('revise', { missing })
}
