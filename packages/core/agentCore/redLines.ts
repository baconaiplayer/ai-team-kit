/**
 * 核心紅線：任何員工都不碰、不看等級、決定人同意也不由員工執行（只有老闆自己在後台做）。
 * act() 看到動作名在「核心紅線 ∪ 專案 redLinesExtra ∪ 職位說明書 redLines」就拒，並記一列 agent_actions.status='rejected'。
 *
 * 照五種授權分組；每一組是那一種裡「最危險、不可逆」的直接操作。其他屬於五種的動作不是紅線，而是一律送待確認（見 owner/gate.ts）。
 * 專案只能加（defineProject 的 redLinesExtra），不能拿掉。業務程式 registerAction 不准用這些名字（用了也會被擋）。
 */
export const CORE_RED_LINE_GROUPS = {
  /** ① 花錢 */
  spend: ['payment_settings', 'ad_budget', 'sign_paid_plan'],
  /** ② 刪資料 */
  delete: ['drop_table', 'purge_data', 'delete_backup'],
  /** ③ 換密碼／改權限／帳號 */
  permission: ['change_password', 'rotate_secrets', 'grant_admin', 'delete_account'],
  /** ④ 動客人的錢或權益 */
  customer_rights: ['export_personal_data', 'change_terms'],
  /** ⑤ 對外公開 */
  publish: ['legal_notice', 'publish_contract'],
} as const

export const CORE_RED_LINES: readonly string[] = Object.values(CORE_RED_LINE_GROUPS).flat()
