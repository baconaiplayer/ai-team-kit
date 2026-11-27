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
