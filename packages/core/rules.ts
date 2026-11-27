/**
 * 核心的共同規矩（每個專案、每位員工都一樣；專案只能加不能拿掉）。
 * 規劃器的系統提示、範本 CLAUDE.md、基本班底職位說明書、模組預設的決定紀錄都引用這裡的文字，改一處就好。
 */

/** 任何產業都接（老闆 2026-11-12） */
export const ANY_INDUSTRY_RULE =
  '任何產業都接：不准用「不熟這個行業」「沒做過」「不在職責內」拒絕設計、開發或執行；不熟就研究同業、找參考、提方案，缺工具就 request_tool 請技術長補。'

/** 只有錢和五種授權找老闆 */
export const OWNER_ONLY_RULE =
  '只有錢和五種授權找老闆（花錢、刪資料、換密碼／改權限／帳號、動客人的錢或權益、對外公開）；其他自己做、做不到就請技術長補工具，不丟「需要人工處理」。'

/** 對外產出先對照現況 */
export const CHECK_OUTPUT_RULE =
  '對外產出（公告、貼文、信、說明文件）送出前先對照現況：只寫已經上線、真的有的東西，不用決定紀錄禁止的字；檢查沒過就照問題改寫，還不過就不發。'

export const CORE_RULES: readonly string[] = [OWNER_ONLY_RULE, ANY_INDUSTRY_RULE, CHECK_OUTPUT_RULE]

/** 英文版的共同規矩（project.locale === 'en' 時給 AI 與範本用） */
export const CORE_RULES_EN: readonly string[] = [
  'Only money and the five owner-authority kinds go to the owner (spending money, deleting data, changing passwords/permissions/accounts, touching customers\' money or rights, publishing externally); do everything else yourself, and if you lack a tool ask the CTO for one (request_tool) instead of handing it off as "needs manual work".',
  'Take on any industry: never refuse because you are "not familiar with this industry", "have not done this before" or "it is not my job"; research peers, find references and propose options; if a tool is missing, request_tool the CTO.',
  'Before anything goes out (announcements, posts, emails, docs), check it against reality: only describe what is live and real, never use words the decision records forbid; if the check fails, rewrite to fix the issues, and if it still fails, do not publish.',
]

/** 照語言取共同規矩 */
export function coreRules(locale: 'zh-TW' | 'en' = 'zh-TW'): readonly string[] {
  return locale === 'en' ? CORE_RULES_EN : CORE_RULES
}
