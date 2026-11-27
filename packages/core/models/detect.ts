/**
 * 自己找這台電腦能用什麼 AI，自動接上（不用事先知道使用者用哪一家）。
 *
 *   ① 本機模型伺服器：Ollama（:11434）、LM Studio（:1234）、vLLM／llama.cpp／LocalAI 這類 OpenAI 相容的（:8000、:8080），
 *      或 KIT_LOCAL_AI_URLS 指定的網址 → 讀它有哪些模型、照大小分到簡單／一般／困難
 *   ② 環境變數裡的 API 金鑰：Anthropic、OpenAI、Google、OpenRouter、DeepSeek、Groq、Mistral、xAI、Together…
 *      （OpenAI 相容的會去讀它的模型清單，照名字挑；讀不到就用 KIT_MODEL_<家>_<難度> 指定）
 *   ③ 已經登入的 CLI（訂閱，不另外計費）：claude、codex、gemini…
 *
 * 結果是一張「難度 → 模型清單」的表，交給 createModelRouter；同一級照「訂閱 → 本機 → API」排（先用不另外花錢的）。
 * 找不到任何 AI 也不會壞：回空表，規劃器會說「這個專案沒有接 AI」，規則型的事照做。
 * 不送任何資料出去：只問本機伺服器有哪些模型、問 API 有哪些模型（帶金鑰的 GET），不送提示。
 */
import { getLocale, tr, type Locale } from '../i18n'
import { M } from './messages'
import { anthropicProvider, cliProvider, geminiProvider, openaiCompatibleProvider, type Difficulty, type FetchJson, type ModelRef, type ModelTable, type Provider } from './index'

export type Env = Record<string, string | undefined>

export interface DetectedSource {
  id: string
  kind: 'local' | 'api' | 'cli'
  label: string
  models: string[]
  /** 照難度挑好的模型 */
  pick: Partial<Record<Difficulty, string>>
  note?: string
}

export interface DetectResult {
  sources: DetectedSource[]
  models: ModelTable
  providers: Record<string, Provider>
  /** 本機開發工人能用哪個寫程式的工具（有沙箱的優先） */
  codingAgent: { id: string; bin: string; sandbox: 'verified' | 'unverified' } | null
  summary: string
}

/** OpenAI 相容服務：金鑰環境變數 → 網址 */
export const OPENAI_COMPATIBLE_APIS: { id: string; label: string; keyEnv: string; baseUrl: string }[] = [
  { id: 'openai', label: 'OpenAI', keyEnv: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1' },
  { id: 'openrouter', label: 'OpenRouter', keyEnv: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1' },
  { id: 'deepseek', label: 'DeepSeek', keyEnv: 'DEEPSEEK_API_KEY', baseUrl: 'https://api.deepseek.com/v1' },
  { id: 'groq', label: 'Groq', keyEnv: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1' },
  { id: 'mistral', label: 'Mistral', keyEnv: 'MISTRAL_API_KEY', baseUrl: 'https://api.mistral.ai/v1' },
  { id: 'xai', label: 'xAI', keyEnv: 'XAI_API_KEY', baseUrl: 'https://api.x.ai/v1' },
  { id: 'together', label: 'Together', keyEnv: 'TOGETHER_API_KEY', baseUrl: 'https://api.together.xyz/v1' },
  { id: 'fireworks', label: 'Fireworks', keyEnv: 'FIREWORKS_API_KEY', baseUrl: 'https://api.fireworks.ai/inference/v1' },
]

/** 本機伺服器預設要看的網址（OpenAI 相容的 /v1） */
export const LOCAL_AI_URLS = [
  { id: 'ollama', label: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { id: 'local8000', label: '本機模型伺服器（:8000）', url: 'http://127.0.0.1:8000/v1' },
  { id: 'local8080', label: '本機模型伺服器（:8080）', url: 'http://127.0.0.1:8080/v1' },
]

const SMALL = /(mini|nano|small|flash|haiku|lite|tiny|\b[0-4](\.\d+)?b\b|-[0-4]b|:[0-4]b)/i
const LARGE = /(opus|pro\b|ultra|large|max\b|\b(3[2-9]|[4-9]\d|\d{3})b\b|-(3[2-9]|[4-9]\d|\d{3})b|:(3[2-9]|[4-9]\d|\d{3})b|reason|thinking)/i
const NOT_CHAT = /(embed|embedding|whisper|tts|audio|image|dall-e|moderation|rerank|vision-only|search)/i

/** 照名字把模型分到三級：有「小」的字給簡單、有「大」的字給困難、其他一般；同級挑第一個 */
export function pickByName(models: string[]): Partial<Record<Difficulty, string>> {
  const chat = models.filter((m) => !NOT_CHAT.test(m))
  if (!chat.length) return {}
  const small = chat.find((m) => SMALL.test(m))
  const large = chat.find((m) => LARGE.test(m) && !SMALL.test(m))
  const mid = chat.find((m) => m !== small && m !== large && !SMALL.test(m) && !LARGE.test(m)) ?? large ?? small ?? chat[0]
  return { light: small ?? mid, standard: mid, heavy: large ?? mid }
}

/** Ollama 會給參數量：照大小排，最小的給簡單、最大的給困難 */
export function pickBySize(models: { name: string; sizeB?: number }[]): Partial<Record<Difficulty, string>> {
  const chat = models.filter((m) => !NOT_CHAT.test(m.name))
  if (!chat.length) return {}
  const sorted = [...chat].sort((a, b) => (a.sizeB ?? 7) - (b.sizeB ?? 7))
  return { light: sorted[0].name, standard: sorted[Math.floor((sorted.length - 1) / 2)].name, heavy: sorted[sorted.length - 1].name }
}

const sizeOf = (s: unknown): number | undefined => {
  const m = String(s ?? '').match(/([\d.]+)\s*([BM])/i)
  return m ? Number(m[1]) / (m[2].toUpperCase() === 'M' ? 1000 : 1) : undefined
}

async function getJson(fetch: FetchJson, url: string, headers: Record<string, string> = {}): Promise<Record<string, unknown> | null> {
  try {
    const r = await (fetch as unknown as (u: string, i: { method: string; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; text(): Promise<string> }>)(url, { method: 'GET', headers, signal: AbortSignal.timeout(2500) })
    if (!r.ok) return null
    return JSON.parse(await r.text()) as Record<string, unknown>
  } catch {
    return null
  }
}

/** 這個 CLI 在不在（給 findBin 用；測試注入） */
export type BinFinder = (name: string) => string | null

export interface DetectOptions {
  env?: Env
  fetch?: FetchJson
  findBin: BinFinder
  /** 不連網路查 API 的模型清單（只看金鑰在不在） */
  offline?: boolean
  /** summary 與來源名稱的語言（預設 getLocale(env)） */
  locale?: Locale
}

/** CLI 的訂閱：claude 的模型別名是穩的；其他家的 CLI 不給模型名＝用它自己的預設 */
const CLI_AGENTS: { id: string; bin: string; label: 'cliClaude' | 'cliCodex' | 'cliGemini'; pick: Partial<Record<Difficulty, string>>; args: (model: string) => string[]; parse?: (o: string) => string; sandbox: 'verified' | 'unverified' }[] = [
  { id: 'claude-cli', bin: 'claude', label: 'cliClaude', pick: { light: 'haiku', standard: 'sonnet', heavy: 'opus' }, args: (m) => ['-p', '--model', m, '--output-format', 'json', '--permission-mode', 'dontAsk'], parse: (o) => String(JSON.parse(o).result ?? ''), sandbox: 'verified' },
  { id: 'codex-cli', bin: 'codex', label: 'cliCodex', pick: { light: '', standard: '', heavy: '' }, args: (m) => ['exec', '--sandbox', 'read-only', ...(m ? ['-m', m] : []), '-'], sandbox: 'unverified' },
  { id: 'gemini-cli', bin: 'gemini', label: 'cliGemini', pick: { light: '', standard: '', heavy: '' }, args: (m) => ['--output-format', 'json', ...(m ? ['-m', m] : [])], parse: (o) => String(JSON.parse(o).response ?? ''), sandbox: 'unverified' },
]

export async function detectAi(o: DetectOptions): Promise<DetectResult> {
  const env = o.env ?? process.env
  const locale = o.locale ?? getLocale(env)
  const t = tr(M, locale)
  const fetch = o.fetch ?? (globalThis.fetch as unknown as FetchJson)
  const sources: DetectedSource[] = []
  const providers: Record<string, Provider> = {}

  // ③ 訂閱的 CLI（不另外花錢）
  for (const c of CLI_AGENTS) {
    const bin = o.findBin(c.bin)
    if (!bin) continue
    providers[c.id] = cliProvider({ bin, args: (q) => c.args(q.model), parse: c.parse })
    sources.push({ id: c.id, kind: 'cli', label: t(c.label), models: Object.values(c.pick).filter(Boolean) as string[], pick: c.pick })
  }

  // ① 本機模型伺服器
  const extra = (env.KIT_LOCAL_AI_URLS ?? '').split(/[\s,]+/).filter(Boolean).map((url, i) => ({ id: `local${i + 1}`, label: t('localPort', { s: url }), url: url.replace(/\/+$/, '') }))
  for (const l of [...LOCAL_AI_URLS.map((x) => (locale === 'en' && x.id.startsWith('local') ? { ...x, label: t('localPort', { s: `:${x.url.match(/:(\d+)\//)?.[1] ?? ''}` }) } : x)), ...extra]) {
    let models: { name: string; sizeB?: number }[] = []
    if (l.id === 'ollama') {
      const tags = await getJson(fetch, l.url.replace(/\/v1$/, '/api/tags'))
      models = ((tags?.models as { name?: string; details?: { parameter_size?: string } }[] | undefined) ?? []).filter((m) => m.name).map((m) => ({ name: m.name!, sizeB: sizeOf(m.details?.parameter_size) }))
    } else {
      const list = await getJson(fetch, `${l.url}/models`)
      models = ((list?.data as { id?: string }[] | undefined) ?? []).filter((m) => m.id).map((m) => ({ name: m.id!, sizeB: sizeOf(m.id) }))
    }
    if (!models.length) continue
    providers[l.id] = openaiCompatibleProvider({ baseUrl: l.url, fetch, label: l.label, via: 'subscription' })
    sources.push({ id: l.id, kind: 'local', label: l.label, models: models.map((m) => m.name), pick: pickBySize(models), note: t('localNote') })
  }

  // ② API 金鑰
  if (env.ANTHROPIC_API_KEY) {
    providers.anthropic = anthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, fetch })
    let models: string[] = []
    if (!o.offline) {
      const r = await getJson(fetch, 'https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' })
      models = ((r?.data as { id?: string }[] | undefined) ?? []).map((m) => m.id!).filter(Boolean)
    }
    sources.push({ id: 'anthropic', kind: 'api', label: 'Anthropic API', models, pick: models.length ? pickByName(models) : {} })
  }
  const googleKey = env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY
  if (googleKey) {
    providers.gemini = geminiProvider({ apiKey: googleKey, fetch })
    let models: string[] = []
    if (!o.offline) {
      const r = await getJson(fetch, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': googleKey })
      models = ((r?.models as { name?: string; supportedGenerationMethods?: string[] }[] | undefined) ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => String(m.name).replace(/^models\//, ''))
    }
    sources.push({ id: 'gemini', kind: 'api', label: 'Google Gemini API', models, pick: models.length ? pickByName(models) : {} })
  }
  for (const a of OPENAI_COMPATIBLE_APIS) {
    const key = env[a.keyEnv]
    if (!key) continue
    providers[a.id] = openaiCompatibleProvider({ baseUrl: a.baseUrl, apiKey: key, fetch, label: a.label })
    let models: string[] = []
    if (!o.offline) {
      const r = await getJson(fetch, `${a.baseUrl}/models`, { Authorization: `Bearer ${key}` })
      models = ((r?.data as { id?: string }[] | undefined) ?? []).map((m) => m.id!).filter(Boolean)
    }
    sources.push({ id: a.id, kind: 'api', label: `${a.label} API`, models, pick: models.length ? pickByName(models) : {} })
  }

  // 使用者指定的蓋過自動挑的：KIT_MODEL_<來源>_<LIGHT|STANDARD|HEAVY>=模型名
  for (const s of sources) {
    for (const d of ['light', 'standard', 'heavy'] as Difficulty[]) {
      const v = env[`KIT_MODEL_${s.id.replace(/-/g, '_').toUpperCase()}_${d.toUpperCase()}`]
      if (v) s.pick[d] = v
    }
  }

  // 排序：訂閱 → 本機 → API（先用不另外花錢的）
  const order = { cli: 0, local: 1, api: 2 }
  const ranked = [...sources].sort((a, b) => order[a.kind] - order[b.kind])
  const models: ModelTable = { light: [], standard: [], heavy: [] }
  for (const s of ranked) {
    for (const d of ['light', 'standard', 'heavy'] as Difficulty[]) {
      const m = s.pick[d]
      // CLI 沒給模型名（用它自己的預設）也算一個選項
      if (m !== undefined && (m || s.kind === 'cli')) models[d].push({ provider: s.id, model: m } as ModelRef)
    }
  }

  const agentOrder = ['claude-cli', 'codex-cli', 'gemini-cli']
  const agentSrc = agentOrder.map((id) => CLI_AGENTS.find((c) => c.id === id)!).find((c) => sources.some((s) => s.id === c.id))
  const codingAgent = agentSrc ? { id: agentSrc.bin === 'claude' ? 'claude' : agentSrc.bin, bin: o.findBin(agentSrc.bin)!, sandbox: agentSrc.sandbox } : null

  const summary = sources.length
    ? [
        t('found', { n: sources.length }),
        ...ranked.map((s) => t('srcLine', { label: s.label, n: s.models.length, note: s.note })),
        ...(['light', 'standard', 'heavy'] as const).map((d) => t('levelLine', { label: t(d), s: models[d].map((r) => `${r.provider}/${r.model || t('defaultModel')}`).join(t('listSep')) })),
        codingAgent ? t('coding', { id: codingAgent.id, verified: codingAgent.sandbox === 'verified' }) : t('noCoding'),
      ].join('\n')
    : t('nothingFound')
  return { sources, models, providers, codingAgent, summary }
}

/**
 * 自己找 AI、自己接：回一個照難度挑模型的 AiRunner（找不到任何 AI 就回 null）。
 * overrides：專案想固定某一級用哪些模型就給（會排在自動找到的前面）。
 */
export async function autoModelRouter(o: DetectOptions & { overrides?: Partial<ModelTable>; maxTokens?: Partial<Record<Difficulty, number>>; onFallback?: (p: { difficulty: Difficulty; from: string; error: string }) => void }) {
  const found = await detectAi(o)
  const models: ModelTable = { light: [], standard: [], heavy: [] }
  for (const d of ['light', 'standard', 'heavy'] as Difficulty[]) models[d] = [...(o.overrides?.[d] ?? []), ...found.models[d]]
  const any = models.light.length + models.standard.length + models.heavy.length > 0
  const { createModelRouter } = await import('./index')
  return { runner: any ? createModelRouter({ models, providers: found.providers, maxTokens: o.maxTokens, onFallback: o.onFallback }) : null, found }
}
