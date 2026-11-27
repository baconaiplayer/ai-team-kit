/**
 * 待確認的「白話三段」：每一件送到決定人面前的事一定要有
 *   title  要做什麼（一句白話）｜why 為什麼要做｜effect 同意後會發生什麼
 * 另附影響範圍（scope）與可否撤回（revertible）。缺任何一段、或只有代號的，不准進待確認（退回員工重寫）。
 * 純函式。
 */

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

/** 一段話夠不夠白話：有字、不是代號、至少 6 個字、含中文 */
export function isPlainText(s: unknown): boolean {
  if (typeof s !== 'string') return false
  const t = s.trim()
  if (t.length < MIN_LEN) return false
  if (CODE_ONLY.test(t)) return false
  return /[一-鿿]/.test(t)
}

/**
 * allowedTypes：這個專案能進待確認的種類（核心五種＋專案加的）。type 不在裡面的照樣驗三段，但 type 記成 'other'，
 * 呼叫端（gate）會因為 'other' 不是授權種類而不建待確認。
 */
export function validateDecisionMeta(
  m: Partial<DecisionMeta> | null | undefined,
  allowedTypes: readonly string[] = CORE_OWNER_TYPES,
): { ok: true; meta: DecisionMeta } | { ok: false; missing: string[] } {
  const miss: string[] = []
  if (!m || typeof m !== 'object') return { ok: false, missing: ['要做什麼（title）', '為什麼（why）', '同意後會發生什麼（effect）', '影響範圍（scope）'] }
  if (!isPlainText(m.title)) miss.push('要做什麼（title）')
  if (!isPlainText(m.why)) miss.push('為什麼（why）')
  if (!isPlainText(m.effect)) miss.push('同意後會發生什麼（effect）')
  if (!isPlainText(m.scope)) miss.push('影響範圍（scope）')
  if (typeof m.revertible !== 'boolean') miss.push('可否撤回（revertible）')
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

export function reviseMessage(missing: string[]): string {
  return `退回重寫：待確認要寫成決定人看得懂的白話，缺「${missing.join('、')}」。請用一般中文寫清楚，不要只放代號。`
}
