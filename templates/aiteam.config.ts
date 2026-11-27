/**
 * {{NAME}} 的 AI 團隊設定（專案狀態，模組升級不動）。核心只讀這一份。
 */
import { defineProject } from '@baconaiplayer/ai-team-kit'

export default defineProject({
  key: '{{KEY}}',
  name: '{{NAME}}',
  /** 能按同意／駁回的帳號（老闆） */
  deciders: [{{DECIDERS}}],
  /** 專案加的紅線（動作名；核心五種的紅線拿不掉） */
  redLinesExtra: [],
  /** 專案加的「要老闆授權」種類 */
  ownerTypesExtra: [],
  /** 動作 → 屬於哪一種授權（屬於五種的一律送待確認） */
  actionOwnerTypes: {},
  flags: [],
  timezone: 'Asia/Taipei',
  currency: 'TWD',
  schema: '{{SCHEMA}}',
  /** 語言：給老闆的訊息、給 AI 的指示（zh-TW｜en） */
  locale: '{{LOCALE}}',
  toolLabels: {},
  /**
   * 任務分難度（選模型用，模型表在 ai/models.ts）：任務類型 → light／standard／heavy，或加關鍵字。
   * 沒列的照核心預設（資料庫、金流、權限、架構類 heavy；整理、摘要、回覆類 light；判不出來 standard）。
   */
  difficulty: { byType: {}, heavyWords: [], lightWords: [] },
})

/**
 * 網站固定上線日（createSiteRelease）：錨點＝第一個上線日、之後每 days 天一版、releaseHour 點上線（專案時區）。
 * 只有 AI 團隊的 commit（訊息帶「Team-Task: <任務 id>」）會被自動推；開關 site_auto_release 開了才推。
 */
export const release = {
  cadence: { anchor: '2027-01-05', days: 14, releaseHour: 4, timezone: 'Asia/Taipei' },
  trailerPrefix: 'Team',
  offPeakHours: [3, 6] as [number, number],
  maxPerDay: 3,
}
