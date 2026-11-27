/**
 * 專案設定檔：專案把自己的東西註冊進來，核心只讀這一份。
 *
 *   export default defineProject({ key: 'demo', name: '示範專案', deciders: ['owner_a'], ... })
 *
 * 只能「加」：紅線（redLinesExtra）、要老闆授權的種類（ownerTypesExtra）、動作分類（actionOwnerTypes）。
 * 核心五種授權與核心紅線拿不掉。
 */
import { CORE_RED_LINES } from './agentCore/redLines'
import { assertActionName } from './agentCore/registry'
import type { DifficultyRules } from './models'
import { defineMessages, getLocale, isLocale, tr, type Locale } from './i18n'
import type { Notify } from './agentCore/types'
import type { SlaConfig } from './agentCore/sla'
import type { OwnerTypeResolver } from './owner/gate'
import { CORE_OWNER_TYPES } from './owner/text'

export interface ProjectFlag {
  key: string
  enabledByDefault: boolean
  description?: string
}

export interface ProjectConfig {
  /** 專案代號：小寫英數、底線、連字號 */
  key: string
  /** 專案名稱（人看的） */
  name: string
  /** 能按同意／駁回的帳號（至少一位） */
  deciders: string[]
  /** 通知出口；沒給＝不通知 */
  notify?: Notify
  /** 專案加的紅線（動作名） */
  redLinesExtra?: string[]
  /** 專案加的「要老闆授權」種類（例：遊戲平衡大改 'balance'） */
  ownerTypesExtra?: string[]
  /** 動作 → 屬於哪一種授權（屬於五種的動作一律送待確認） */
  actionOwnerTypes?: Record<string, OwnerTypeResolver>
  /** 專案自己的開關（syncRoles 時沒列就插） */
  flags?: ProjectFlag[]
  /** 時區（今天、這個月怎麼算），預設 Asia/Taipei */
  timezone?: string
  /** 語言：給老闆的訊息、給 AI 的指示、指令列輸出（zh-TW 預設｜en） */
  locale?: Locale
  /** 預算幣別（只是標示），預設 TWD */
  currency?: string
  /** 待確認預設有效時數，預設 24 */
  approvalTtlHours?: number
  /** 收件匣管的任務待確認過期時交給誰重送，預設 coo */
  approvalExpiredAssignee?: string
  /** 動作名 → 中文標籤 */
  toolLabels?: Record<string, string>
  /** 任務期限 */
  sla?: SlaConfig
  /** 資料庫 schema，預設 aiteam（共用資料庫時用 <key>_aiteam） */
  schema?: string
  /** 任務分難度的規則（選模型用；沒給用核心預設） */
  difficulty?: DifficultyRules
  /**
   * AI 用哪種付費方式。subscriptionOnly＝只准訂閱（CLI、本機模型），環境有付費 API 金鑰健康檢查就紅燈；
   * 預設 false（各家都能接，有金鑰只列出來）。
   */
  aiPolicy?: { subscriptionOnly?: boolean }
}

export interface ResolvedProject extends Readonly<Required<Omit<ProjectConfig, 'notify'>>> {
  readonly notify?: Notify
  /** 核心紅線＋專案紅線 */
  readonly redLines: readonly string[]
  /** 核心五種＋專案加的 */
  readonly ownerTypes: readonly string[]
}

const M = defineMessages({
  badKey: { 'zh-TW': (v: { key: string }) => `專案 key 只能小寫英數、底線、連字號（2～40 字）：${v.key}`, en: (v: { key: string }) => `project key may only use lowercase letters, digits, underscores and hyphens (2-40 chars): ${v.key}` },
  noName: { 'zh-TW': '專案要有 name', en: 'project needs a name' },
  noDeciders: { 'zh-TW': '專案至少要有一位決定人（deciders）', en: 'project needs at least one decider (deciders)' },
  badOwnerTypeExtra: { 'zh-TW': (v: { t: string }) => `ownerTypesExtra 只能小寫英數底線：${v.t}`, en: (v: { t: string }) => `ownerTypesExtra may only use lowercase letters, digits and underscores: ${v.t}` },
  badSchema: { 'zh-TW': (v: { s: string }) => `schema 名稱不合法：${v.s}`, en: (v: { s: string }) => `invalid schema name: ${v.s}` },
  badTtl: { 'zh-TW': 'approvalTtlHours 要大於 0', en: 'approvalTtlHours must be greater than 0' },
  dupFlag: { 'zh-TW': (v: { key: string }) => `開關重複：${v.key}`, en: (v: { key: string }) => `duplicate flag: ${v.key}` },
})

const KEY_RE = /^[a-z][a-z0-9_-]{1,39}$/
const SCHEMA_RE = /^[a-z][a-z0-9_]{0,62}$/

export function defineProject(c: ProjectConfig): ResolvedProject {
  const lang: Locale = isLocale(c.locale) ? c.locale : getLocale()
  const t = tr(M, lang)
  if (!KEY_RE.test(c.key ?? '')) throw new Error(t('badKey', { key: String(c.key) }))
  if (!c.name?.trim()) throw new Error(t('noName'))
  const deciders = [...new Set((c.deciders ?? []).map((d) => String(d).trim()).filter(Boolean))]
  if (!deciders.length) throw new Error(t('noDeciders'))
  const ownerTypesExtra = [...new Set(c.ownerTypesExtra ?? [])]
  for (const x of ownerTypesExtra) if (!/^[a-z][a-z0-9_]*$/.test(x)) throw new Error(t('badOwnerTypeExtra', { t: x }))
  const schema = c.schema ?? 'aiteam'
  if (!SCHEMA_RE.test(schema)) throw new Error(t('badSchema', { s: schema }))
  const ttl = c.approvalTtlHours ?? 24
  if (!(ttl > 0)) throw new Error(t('badTtl'))
  const redLinesExtra = [...new Set(c.redLinesExtra ?? [])]
  for (const n of redLinesExtra) assertActionName(n, 'redLinesExtra', lang)
  for (const n of Object.keys(c.actionOwnerTypes ?? {})) assertActionName(n, 'actionOwnerTypes', lang)
  const flags = c.flags ?? []
  const seen = new Set<string>()
  for (const f of flags) {
    if (seen.has(f.key)) throw new Error(t('dupFlag', { key: f.key }))
    seen.add(f.key)
  }
  return Object.freeze({
    key: c.key,
    name: c.name.trim(),
    deciders,
    notify: c.notify,
    redLinesExtra,
    ownerTypesExtra,
    actionOwnerTypes: { ...(c.actionOwnerTypes ?? {}) },
    flags,
    timezone: c.timezone ?? 'Asia/Taipei',
    locale: isLocale(c.locale) ? c.locale : 'zh-TW',
    currency: c.currency ?? 'TWD',
    approvalTtlHours: ttl,
    approvalExpiredAssignee: c.approvalExpiredAssignee ?? 'coo',
    toolLabels: { ...(c.toolLabels ?? {}) },
    sla: c.sla ?? {},
    schema,
    difficulty: c.difficulty ?? {},
    aiPolicy: { subscriptionOnly: c.aiPolicy?.subscriptionOnly === true },
    redLines: Object.freeze([...new Set([...CORE_RED_LINES, ...redLinesExtra])]),
    ownerTypes: Object.freeze([...CORE_OWNER_TYPES, ...ownerTypesExtra]),
  })
}
