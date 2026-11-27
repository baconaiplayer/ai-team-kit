/**
 * 每個員工都有的收件匣工具（任務一定有出路）。職位說明書的 tools 一律 `...INBOX_TOOLS`、dailyCaps `...INBOX_CAPS`。
 *
 * - escalate_to_owner（L1）：五種要老闆授權的事 → 附完整提案送待確認；同意後有「後續動作」由原員工照那份參數做（紅線除外）。
 * - request_tool（L3）：缺工具 → 派一張 build_tool 給技術長，原任務停著等，補好自動回原員工再做。
 * - delegate_task（L3）：拆小、交給別的員工（建子任務）。
 * - query_view（L3）：讀技術長補的唯讀 view。
 * - chat_task（L3）：在任務底下留話、問同事。
 * 收件匣的處理器框架是 K2-1；這裡先放工具與上限的定義。
 */
import type { ActionLevel } from './types'

export const INBOX_TOOLS: Record<string, ActionLevel> = {
  escalate_to_owner: 'L1',
  request_tool: 'L3',
  delegate_task: 'L3',
  query_view: 'L3',
  chat_task: 'L3',
  /** 品質檢查擋了幾次（只記錄，quality.logQualityBlock） */
  quality_block: 'L3',
}

export const INBOX_CAPS: Record<string, number> = {
  escalate_to_owner: 10,
  request_tool: 5,
  delegate_task: 20,
  query_view: 30,
  chat_task: 50,
}
