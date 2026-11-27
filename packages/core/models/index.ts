/**
 * 依任務難度挑模型（不綁任何一家）。
 *
 *   ① classifyDifficulty：派工時把每件事分成 light（簡單）／standard（一般）／heavy（困難）。
 *      先看明寫的（payload.difficulty，PM 派工時可以標）→ 專案設定的任務類型表 → 關鍵字 → 內容長度；失敗過就往上升一級。純規則，不花 AI。
 *   ② createModelRouter：一個 AiRunner，難度 → 專案設定的模型清單（可以混用各家：Anthropic、OpenAI、Google、
 *      本機 Ollama、OpenRouter、訂閱的 CLI…）。同一級照順序試（前一個掛了換下一個）；每級有回答長度上限。
 *   ③ 各家接頭：anthropicProvider、openaiCompatibleProvider（OpenAI 與所有相容的服務：OpenRouter、DeepSeek、Groq、
 *      Together、Ollama、LM Studio、vLLM…）、geminiProvider、cliProvider（本機指令，例如訂閱的 claude -p、gemini、codex）。
 *      fetch 由專案注入；金鑰從專案的密鑰檔來，不進 repo。
 */
import { spawn } from 'node:child_process'
import type { AiRunner } from '../inbox/types'
import { getLocale, tr, type Locale } from '../i18n'
import { M } from './messages'

export type Difficulty = 'light' | 'standard' | 'heavy'
export const DIFFICULTIES: readonly Difficulty[] = ['light', 'standard', 'heavy']
export const isDifficulty = (v: unknown): v is Difficulty => typeof v === 'string' && (DIFFICULTIES as readonly string[]).includes(v)
export const harder = (d: Difficulty, n = 1): Difficulty => DIFFICULTIES[Math.min(DIFFICULTIES.length - 1, DIFFICULTIES.indexOf(d) + n)]

// ─────────────────────────────── ① 分難度 ───────────────────────────────

export interface DifficultyRules {
  /** 任務類型 → 難度（蓋過核心預設） */
  byType?: Record<string, Difficulty>
  /** 標題或內容有這些字 → heavy／light（小寫比對） */
  heavyWords?: string[]
  lightWords?: string[]
  /** 內容超過幾個字至少算 standard（預設 4000） */
  longChars?: number
}

/** 核心預設：修測試、補工具、退版、資料庫、金流、權限、架構這類算困難；整理、摘要、回覆、翻譯、錯字算簡單 */
export const CORE_DIFFICULTY_BY_TYPE: Record<string, Difficulty> = {
  deploy_regression: 'heavy', release_rethink: 'heavy',
  ci_fix: 'standard', build_tool: 'standard', dev_request: 'standard', pm_adjust: 'standard', meeting_action: 'standard',
  duty_job_alert: 'light', content_fix: 'light', ci_run: 'light',
}
export const CORE_HEAVY_WORDS = ['資料庫', 'migration', '架構', '重構', 'refactor', '金流', '付款', '權限', '資安', 'security', '效能', 'performance', '退版', '併發', 'race', '加密', 'database', 'architecture', 'payment', 'permission', 'rollback', 'concurrency', 'encryption']
export const CORE_LIGHT_WORDS = ['整理', '摘要', '總結', '回覆', '翻譯', '錯字', '格式', '通知', '常見問題', 'faq', 'typo', '提醒', '紀錄', 'summary', 'summarize', 'reply', 'translate', 'reminder', 'notification']

export interface DifficultyTask {
  type: string
  title?: string | null
  payload?: unknown
  /** 失敗過幾次（任務的 attempts 或本機開發的 fails） */
  fails?: number
}

export function classifyDifficulty(t: DifficultyTask, rules: DifficultyRules = {}, locale: Locale = 'zh-TW'): { level: Difficulty; reasons: string[] } {
  const m = tr(M, locale)
  const p = (t.payload && typeof t.payload === 'object' ? t.payload : {}) as Record<string, unknown>
  const reasons: string[] = []
  let level: Difficulty
  const text = `${t.title ?? ''} ${typeof p.need === 'string' ? p.need : ''} ${typeof p.detail === 'string' ? p.detail : ''}`.toLowerCase()
  const has = (words: string[]) => words.find((w) => text.includes(w.toLowerCase()))
  const byType = { ...CORE_DIFFICULTY_BY_TYPE, ...(rules.byType ?? {}) }
  if (isDifficulty(p.difficulty)) {
    level = p.difficulty
    reasons.push(m('rsMarked'))
  } else if (byType[t.type]) {
    level = byType[t.type]
    reasons.push(m('rsType', { type: t.type }))
  } else {
    const heavy = has([...CORE_HEAVY_WORDS, ...(rules.heavyWords ?? [])])
    const light = has([...CORE_LIGHT_WORDS, ...(rules.lightWords ?? [])])
    level = heavy ? 'heavy' : light ? 'light' : 'standard'
    reasons.push(heavy ? m('rsWord', { s: heavy }) : light ? m('rsWord', { s: light }) : m('rsUnknown'))
  }
  const size = JSON.stringify(t.payload ?? '').length
  if (level === 'light' && size > (rules.longChars ?? 4000)) {
    level = 'standard'
    reasons.push(m('rsLong', { n: size }))
  }
  const fails = Math.max(0, Number(t.fails) || 0)
  if (fails > 0 && level !== 'heavy') {
    level = harder(level, fails)
    reasons.push(m('rsFails', { n: fails }))
  }
  return { level, reasons }
}

/** 舊的 tier（fast／strong）對到難度：沒給難度時用 */
export const difficultyOfTier = (tier: 'fast' | 'strong'): Difficulty => (tier === 'fast' ? 'light' : 'standard')

// ─────────────────────────────── ② 依難度挑模型 ───────────────────────────────

export interface ModelRef {
  /** 接頭名字（providers 的 key）：anthropic、openai、gemini、ollama、openrouter、claude-cli…自己取 */
  provider: string
  /** 那一家的模型名稱 */
  model: string
  /** 這個模型最多回幾個 token（再跟這一級的上限取小的） */
  maxTokens?: number
}
export type ModelTable = Record<Difficulty, ModelRef[]>

export interface ProviderRequest { model: string; system: string; user: string; maxTokens: number; agentId: string; purpose: string }
export interface ProviderResponse { text: string; via?: 'subscription' | 'api'; costUsd?: number; inputTokens?: number; outputTokens?: number }
export type Provider = (req: ProviderRequest) => Promise<ProviderResponse>

/** 每一級預設的回答長度上限（token）：簡單的事不用長篇 */
export const DEFAULT_MAX_TOKENS: Record<Difficulty, number> = { light: 800, standard: 2500, heavy: 8000 }

export interface ModelRouterOptions {
  models: Partial<ModelTable>
  providers: Record<string, Provider>
  maxTokens?: Partial<Record<Difficulty, number>>
  /** 換模型時通知（記錄用；丟錯不影響） */
  onFallback?: (p: { difficulty: Difficulty; from: string; error: string }) => void
  /** 錯誤訊息的語言（預設 getLocale()；有專案就給 project.locale） */
  locale?: Locale
}

/**
 * 回一個 AiRunner：req.difficulty（沒給就看 req.tier：fast＝light、strong＝standard）→ 那一級的模型清單照順序試。
 * 那一級沒設模型就往上一級找（light 沒設用 standard 的）。回的 model 是「接頭/模型」。
 */
export function createModelRouter(o: ModelRouterOptions): AiRunner {
  const caps = { ...DEFAULT_MAX_TOKENS, ...(o.maxTokens ?? {}) }
  const m = tr(M, o.locale ?? getLocale())
  const listFor = (d: Difficulty): { level: Difficulty; refs: ModelRef[] } => {
    for (let i = DIFFICULTIES.indexOf(d); i < DIFFICULTIES.length; i++) {
      const lv = DIFFICULTIES[i]
      const refs = (o.models[lv] ?? []).filter((r) => o.providers[r.provider])
      if (refs.length) return { level: lv, refs }
    }
    return { level: d, refs: [] }
  }
  return async (req) => {
    const want = isDifficulty(req.difficulty) ? req.difficulty : difficultyOfTier(req.tier)
    const { level, refs } = listFor(want)
    if (!refs.length) throw new Error(m('noModels', { d: want }))
    let last = ''
    for (const ref of refs) {
      const maxTokens = Math.min(req.maxTokens ?? caps[level], ref.maxTokens ?? Infinity, caps[level])
      try {
        const r = await o.providers[ref.provider]({ model: ref.model, system: req.system, user: req.user, maxTokens, agentId: req.agentId, purpose: req.purpose })
        return { text: r.text, model: `${ref.provider}/${ref.model}`, via: r.via ?? 'api', costUsd: r.costUsd, difficulty: level, inputTokens: r.inputTokens, outputTokens: r.outputTokens }
      } catch (e) {
        last = e instanceof Error ? e.message : String(e)
        try { o.onFallback?.({ difficulty: level, from: `${ref.provider}/${ref.model}`, error: last }) } catch { /* 記錄失敗不影響 */ }
      }
    }
    throw new Error(m('allFailed', { d: level, s: last }))
  }
}

// ─────────────────────────────── ③ 各家接頭 ───────────────────────────────

export type FetchJson = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

async function postJson(fetch: FetchJson, label: string, url: string, headers: Record<string, string>, body: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const t = await r.text()
  if (!r.ok) throw new Error(tr(M, getLocale())('httpFailed', { label, status: r.status, s: t.slice(0, 300) }))
  return JSON.parse(t) as Record<string, unknown>
}

/** Anthropic Messages API（API 金鑰計費）。訂閱用 cliProvider 接 claude -p */
export function anthropicProvider(o: { apiKey: string; fetch: FetchJson; baseUrl?: string }): Provider {
  return async (q) => {
    const j = await postJson(o.fetch, 'Anthropic', `${o.baseUrl ?? 'https://api.anthropic.com'}/v1/messages`, { 'x-api-key': o.apiKey, 'anthropic-version': '2023-06-01' }, {
      model: q.model, max_tokens: q.maxTokens, system: q.system, messages: [{ role: 'user', content: q.user }],
    })
    const content = (j.content as { type?: string; text?: string }[] | undefined) ?? []
    const usage = j.usage as { input_tokens?: number; output_tokens?: number } | undefined
    return { text: content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join(''), via: 'api', inputTokens: usage?.input_tokens, outputTokens: usage?.output_tokens }
  }
}

/** OpenAI Chat Completions 格式：OpenAI、OpenRouter、DeepSeek、Groq、Together、Mistral、本機 Ollama（http://localhost:11434/v1）、LM Studio、vLLM… */
export function openaiCompatibleProvider(o: { baseUrl: string; apiKey?: string; fetch: FetchJson; label?: string; headers?: Record<string, string>; via?: 'api' | 'subscription' }): Provider {
  return async (q) => {
    const j = await postJson(o.fetch, o.label ?? tr(M, getLocale())('openaiCompat'), `${o.baseUrl.replace(/\/+$/, '')}/chat/completions`, { ...(o.apiKey ? { Authorization: `Bearer ${o.apiKey}` } : {}), ...(o.headers ?? {}) }, {
      model: q.model, max_tokens: q.maxTokens, messages: [{ role: 'system', content: q.system }, { role: 'user', content: q.user }],
    })
    const msg = (j.choices as { message?: { content?: unknown } }[] | undefined)?.[0]?.message?.content
    const usage = j.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined
    return { text: typeof msg === 'string' ? msg : Array.isArray(msg) ? msg.map((x) => (x as { text?: string }).text ?? '').join('') : '', via: o.via ?? 'api', inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens }
  }
}

/** Google Gemini generateContent（金鑰放 header，不放網址） */
export function geminiProvider(o: { apiKey: string; fetch: FetchJson; baseUrl?: string }): Provider {
  return async (q) => {
    const j = await postJson(o.fetch, 'Gemini', `${o.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta'}/models/${encodeURIComponent(q.model)}:generateContent`, { 'x-goog-api-key': o.apiKey }, {
      systemInstruction: { parts: [{ text: q.system }] },
      contents: [{ role: 'user', parts: [{ text: q.user }] }],
      generationConfig: { maxOutputTokens: q.maxTokens },
    })
    const parts = ((j.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined)?.[0]?.content?.parts) ?? []
    const usage = j.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number } | undefined
    return { text: parts.map((p) => p.text ?? '').join(''), via: 'api', inputTokens: usage?.promptTokenCount, outputTokens: usage?.candidatesTokenCount }
  }
}

/**
 * 本機指令（訂閱或本機模型）：args 給參數、prompt 從 stdin 餵；parse 從 stdout 取回答。
 * 環境只帶作業系統要的（不帶任何 API 金鑰，訂閱的 CLI 才不會改走 API 計費）。
 * 例：claude 訂閱 → cliProvider({ bin: 'claude', args: (q) => ['-p', '--model', q.model, '--output-format', 'json', '--permission-mode', 'dontAsk'], parse: (o) => JSON.parse(o).result })
 */
export function cliProvider(o: { bin: string; args: (q: ProviderRequest) => string[]; parse?: (stdout: string) => string; timeoutMs?: number; env?: Record<string, string> }): Provider {
  return (q) =>
    new Promise((ok, bad) => {
      const keep = ['PATH', 'Path', 'HOME', 'USER', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR']
      const env: Record<string, string> = {}
      for (const k of keep) if (process.env[k]) env[k] = process.env[k]!
      const p = spawn(o.bin, o.args(q), { env: { ...env, ...(o.env ?? {}) }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      let out = ''
      let err = ''
      p.stdout.on('data', (d) => (out += d))
      p.stderr.on('data', (d) => (err += d))
      const t = setTimeout(() => p.kill('SIGKILL'), o.timeoutMs ?? 10 * 60_000)
      p.on('error', (e) => { clearTimeout(t); bad(e) })
      p.on('close', (code) => {
        clearTimeout(t)
        if (code !== 0) return bad(new Error(tr(M, getLocale())('cliExit', { bin: o.bin, code, s: err.slice(-300) })))
        try { ok({ text: o.parse ? o.parse(out) : out.trim(), via: 'subscription' }) } catch (e) { bad(e) }
      })
      p.stdin.end(`${q.system}\n\n${q.user}`)
    })
}
