/** ci（自動測試接進團隊）給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type L = { label: string }

export const M = defineMessages({
  prod: { 'zh-TW': '正式站', en: 'production' },
  smoke: { 'zh-TW': (v: { branch: string }) => `${v.branch} 冒煙測`, en: (v: { branch: string }) => `${v.branch} smoke test` },
  nightly: { 'zh-TW': '夜間巡檢', en: 'nightly check' },
  auto: { 'zh-TW': (v: { branch: string }) => `${v.branch} 自動測試`, en: (v: { branch: string }) => `${v.branch} tests` },
  runTitle: { 'zh-TW': (v: L & { sha: string }) => `${v.label}（${v.sha}）`, en: (v: L & { sha: string }) => `${v.label} (${v.sha})` },
  started: { 'zh-TW': (v: L) => `開始跑：${v.label}`, en: (v: L) => `Started: ${v.label}` },
  noDetail: { 'zh-TW': (v: { g: string }) => `${v.g}（沒抓到明細，看 CI 記錄）`, en: (v: { g: string }) => `${v.g} (no details captured, see the CI log)` },
  notSuccess: { 'zh-TW': (v: { g: string; r: string }) => `${v.g}：${v.r}（不是成功，當失敗處理）`, en: (v: { g: string; r: string }) => `${v.g}: ${v.r} (not a success, treated as a failure)` },
  noResults: { 'zh-TW': 'CI 沒回任何一項成功的結果（沒跑到測試，當失敗處理）', en: 'CI returned no successful result (tests did not run; treated as a failure)' },
  passed: { 'zh-TW': (v: L) => `${v.label}全過`, en: (v: L) => `${v.label}: all passed` },
  cancelled: { 'zh-TW': (v: L) => `${v.label}被新的推版取代，略過`, en: (v: L) => `${v.label}: replaced by a newer push, skipped` },
  failed: { 'zh-TW': (v: L & { n: number }) => `${v.label} ${v.n} 項失敗，交給技術長`, en: (v: L & { n: number }) => `${v.label}: ${v.n} failed, handed to the CTO` },
  fixTitle: { 'zh-TW': (v: { branch: string; n: number }) => `修測試：${v.branch} ${v.n} 項失敗`, en: (v: { branch: string; n: number }) => `Fix tests: ${v.branch}, ${v.n} failed` },
  received: { 'zh-TW': (v: { title: string }) => `收到：${v.title}`, en: (v: { title: string }) => `Received: ${v.title}` },
  green: { 'zh-TW': (v: { branch: string }) => `${v.branch} 測試轉綠，結案`, en: (v: { branch: string }) => `${v.branch} tests are green again; closed` },
  nightlyProblem: { 'zh-TW': (v: { n: number }) => `昨晚自動測試 ${v.n} 項失敗（技術長處理中）`, en: (v: { n: number }) => `Last night's tests: ${v.n} failed (the CTO is on it)` },
  needFields: { 'zh-TW': 'run_id、branch、sha、event 必填', en: 'run_id, branch, sha and event are required' },
  badPhase: { 'zh-TW': 'phase 要是 start 或 finish', en: 'phase must be start or finish' },
})
