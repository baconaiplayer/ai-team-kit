/** 模型挑選、偵測、用量報表給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type S = { s: string }

export const M = defineMessages({
  // ── 分難度（index.ts）──
  rsMarked: { 'zh-TW': '派工時標的', en: 'set when assigned' },
  rsType: { 'zh-TW': (v: { type: string }) => `任務類型 ${v.type}`, en: (v: { type: string }) => `task type ${v.type}` },
  rsWord: { 'zh-TW': (v: S) => `提到「${v.s}」`, en: (v: S) => `mentions "${v.s}"` },
  rsUnknown: { 'zh-TW': '判不出來，當一般', en: 'unclear, treated as standard' },
  rsLong: { 'zh-TW': (v: { n: number }) => `內容很長（${v.n} 字）`, en: (v: { n: number }) => `long content (${v.n} chars)` },
  rsFails: { 'zh-TW': (v: { n: number }) => `失敗過 ${v.n} 次，升一級`, en: (v: { n: number }) => `failed ${v.n} time${v.n === 1 ? '' : 's'}, moved up a level` },

  // ── 路由與接頭（index.ts）──
  noModels: { 'zh-TW': (v: { d: string }) => `難度 ${v.d} 以上都沒有設定可用的模型（檢查 models 與 providers）`, en: (v: { d: string }) => `No usable model set for difficulty ${v.d} or above (check models and providers)` },
  allFailed: { 'zh-TW': (v: { d: string; s: string }) => `難度 ${v.d} 的模型都失敗了：${v.s}`, en: (v: { d: string; s: string }) => `All models for difficulty ${v.d} failed: ${v.s}` },
  httpFailed: { 'zh-TW': (v: { label: string; status: number; s: string }) => `${v.label} ${v.status}：${v.s}`, en: (v: { label: string; status: number; s: string }) => `${v.label} ${v.status}: ${v.s}` },
  openaiCompat: { 'zh-TW': 'OpenAI 相容', en: 'OpenAI-compatible' },
  cliExit: { 'zh-TW': (v: { bin: string; code: number | null; s: string }) => `${v.bin} 結束碼 ${v.code}：${v.s}`, en: (v: { bin: string; code: number | null; s: string }) => `${v.bin} exit code ${v.code}: ${v.s}` },

  // ── 偵測（detect.ts）──
  localPort: { 'zh-TW': (v: S) => `本機模型伺服器（${v.s}）`, en: (v: S) => `Local model server (${v.s})` },
  localNote: { 'zh-TW': '本機，不花錢、資料不出這台電腦', en: 'local: free, data stays on this machine' },
  cliClaude: { 'zh-TW': 'Claude（訂閱，claude -p）', en: 'Claude (subscription, claude -p)' },
  cliCodex: { 'zh-TW': 'Codex（訂閱，codex exec）', en: 'Codex (subscription, codex exec)' },
  cliGemini: { 'zh-TW': 'Gemini（gemini -p）', en: 'Gemini (gemini -p)' },
  found: { 'zh-TW': (v: { n: number }) => `找到 ${v.n} 個 AI 來源：`, en: (v: { n: number }) => `Found ${v.n} AI source${v.n === 1 ? '' : 's'}:` },
  srcLine: { 'zh-TW': (v: { label: string; n: number; note?: string }) => `  - ${v.label}${v.n ? `（${v.n} 個模型）` : ''}${v.note ? `：${v.note}` : ''}`, en: (v: { label: string; n: number; note?: string }) => `  - ${v.label}${v.n ? ` (${v.n} model${v.n === 1 ? '' : 's'})` : ''}${v.note ? `: ${v.note}` : ''}` },
  light: { 'zh-TW': '簡單', en: 'Light' },
  standard: { 'zh-TW': '一般', en: 'Standard' },
  heavy: { 'zh-TW': '困難', en: 'Heavy' },
  levelLine: { 'zh-TW': (v: { label: string; s: string }) => `${v.label} → ${v.s || '（沒有）'}`, en: (v: { label: string; s: string }) => `${v.label} → ${v.s || '(none)'}` },
  defaultModel: { 'zh-TW': '預設', en: 'default' },
  coding: { 'zh-TW': (v: { id: string; verified: boolean }) => `寫程式：${v.id}${v.verified ? '（沙箱已驗證）' : '（實驗性）'}`, en: (v: { id: string; verified: boolean }) => `Coding: ${v.id}${v.verified ? ' (sandbox verified)' : ' (experimental)'}` },
  noCoding: { 'zh-TW': '寫程式：找不到可以寫程式的 AI 工具（本機開發工人不會動，其他照常）', en: 'Coding: no coding AI found (the local dev worker stays idle, everything else runs as usual)' },
  nothingFound: { 'zh-TW': '這台電腦沒找到任何 AI：沒有登入的 CLI、沒有本機模型伺服器、也沒有 API 金鑰。規則型的工作照做；要讓 AI 員工動腦，裝一個（例：Ollama 免費本機、或登入 claude／codex），或在設定檔填一家的 API 金鑰。', en: 'No AI found on this machine: no signed-in CLI, no local model server, no API key. Rule-based work still runs; to let the AI staff think, install one (e.g. Ollama, free and local, or sign in to claude / codex), or put an API key for any provider in the config file.' },
  listSep: { 'zh-TW': '、', en: ', ' },

  // ── 用量報表（usage.ts）──
  noAnswer: { 'zh-TW': '（沒拿到回答）', en: '(no answer)' },
  tuneUp: { 'zh-TW': (v: { type: string; from: string; rate: string; n: number; to: string }) => `任務類型 ${v.type} 在 ${v.from} 失敗率 ${v.rate}（${v.n} 次），建議改 ${v.to}`, en: (v: { type: string; from: string; rate: string; n: number; to: string }) => `Task type ${v.type} fails ${v.rate} of the time at ${v.from} (${v.n} calls): suggest ${v.to}` },
  tuneDown: { 'zh-TW': (v: { type: string; rate: string; n: number }) => `任務類型 ${v.type} 在 heavy 成功率 ${v.rate}（${v.n} 次），可以試著改 standard（省額度）`, en: (v: { type: string; rate: string; n: number }) => `Task type ${v.type} succeeds ${v.rate} of the time at heavy (${v.n} calls): try standard (saves quota)` },
  uLight: { 'zh-TW': '簡單', en: 'light' },
  uStandard: { 'zh-TW': '一般', en: 'standard' },
  uHeavy: { 'zh-TW': '困難', en: 'heavy' },
  uUnknown: { 'zh-TW': '舊資料', en: 'old data' },
  usageLabel: { 'zh-TW': 'AI 用量', en: 'AI usage' },
  calls: { 'zh-TW': (v: { n: number }) => `${v.n} 次`, en: (v: { n: number }) => `${v.n} call${v.n === 1 ? '' : 's'}` },
  okRate: { 'zh-TW': (v: S) => `成功 ${v.s}`, en: (v: S) => `${v.s} ok` },
  tokens: { 'zh-TW': (v: { i: string; o: string }) => `token 進 ${v.i}／出 ${v.o}`, en: (v: { i: string; o: string }) => `tokens in ${v.i} / out ${v.o}` },
  head: { 'zh-TW': (v: { label: string; s: string }) => `${v.label}：${v.s}`, en: (v: { label: string; s: string }) => `${v.label}: ${v.s}` },
  byDiff: { 'zh-TW': (v: S) => `・難度：${v.s}`, en: (v: S) => `- Difficulty: ${v.s}` },
  byModel: { 'zh-TW': (v: S) => `・模型：${v.s}`, en: (v: S) => `- Models: ${v.s}` },
  byAgent: { 'zh-TW': (v: S) => `・用最多：${v.s}`, en: (v: S) => `- Top users: ${v.s}` },
  diffItem: { 'zh-TW': (v: { label: string; n: number; rate: string }) => `${v.label} ${v.n} 次${v.rate ? `（${v.rate}）` : ''}`, en: (v: { label: string; n: number; rate: string }) => `${v.label} ${v.n}${v.rate ? ` (${v.rate})` : ''}` },
  itemSep: { 'zh-TW': '；', en: '; ' },
  tuneHead: { 'zh-TW': '建議調難度（改 aiteam.config.ts 的 difficulty.byType，核心不會自己改）：', en: 'Suggested difficulty changes (edit difficulty.byType in aiteam.config.ts; the core never changes it by itself):' },
  bullet: { 'zh-TW': (v: S) => `・${v.s}`, en: (v: S) => `- ${v.s}` },
  noCalls: { 'zh-TW': 'AI 用量：這段期間沒有呼叫', en: 'AI usage: no calls in this period' },
})
