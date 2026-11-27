/**
 * 語言包（zh-TW／en）。每個模組把自己的字放在同一個資料夾的 `messages.ts`（或檔案旁邊），用 defineMessages 定義，
 * 執行時用 tr(訊息, 語言) 取。語言從哪裡來：
 *   - 有專案的地方：project.locale（defineProject({ locale: 'en' })，預設 zh-TW）
 *   - 沒有專案的地方（指令列、純函式）：getLocale()＝AITEAM_LANG 環境變數 → 系統 LANG（zh 開頭＝zh-TW，其他＝en）→ zh-TW
 *
 * 寫法：
 *   const M = defineMessages({
 *     approvalAsk: { 'zh-TW': (v: { code: string }) => `【待確認 ${v.code}】…`, en: (v) => `[Approval ${v.code}] …` },
 *     done: { 'zh-TW': '做完了', en: 'Done' },
 *   })
 *   const t = tr(M, core.project.locale)
 *   t('approvalAsk', { code })
 */

export type Locale = 'zh-TW' | 'en'
export const LOCALES: readonly Locale[] = ['zh-TW', 'en']

type Text<V> = string | ((v: V) => string)
export type Msg<V = any> = { 'zh-TW': Text<V>; en: Text<V> }
export type Messages = Record<string, Msg>

export function isLocale(v: unknown): v is Locale {
  return v === 'zh-TW' || v === 'en'
}

/** 「zh」「zh_TW.UTF-8」「zh-Hant」→ zh-TW；「en_US」「en」→ en；其他回 null */
export function normalizeLocale(v: string | null | undefined): Locale | null {
  if (!v) return null
  const s = v.toLowerCase()
  if (s.startsWith('zh')) return 'zh-TW'
  if (s.startsWith('en')) return 'en'
  return null
}

let override: Locale | null = null
/** 指令列 --lang 用：這個程序裡沒有專案的地方都用這個語言 */
export function setLocale(l: Locale | null): void {
  override = l
}
export function getLocale(env: Record<string, string | undefined> = process.env): Locale {
  return override ?? normalizeLocale(env.AITEAM_LANG) ?? normalizeLocale(env.LC_ALL || env.LC_MESSAGES || env.LANG) ?? 'zh-TW'
}

export function defineMessages<T extends Messages>(m: T): T {
  return m
}

/** 取字：找不到那個語言就退回 zh-TW（不會丟錯） */
export function tr<T extends Messages>(m: T, locale: Locale = getLocale()) {
  return <K extends keyof T>(key: K, vars?: T[K] extends Msg<infer V> ? V : never): string => {
    const e = m[key]
    const v = (e?.[locale] ?? e?.['zh-TW']) as Text<unknown> | undefined
    if (v == null) return String(key)
    return typeof v === 'function' ? v(vars) : v
  }
}

/** 兩種語言一起給（例：給 AI 的提示要照專案語言，但解析使用者回覆時兩種都要認得） */
export function both<T extends Messages>(m: T, key: keyof T): string[] {
  const e = m[key]
  return LOCALES.map((l) => e?.[l]).filter((x): x is string => typeof x === 'string')
}
