/**
 * 設計部的規則（純函式）：品牌設定檔、規則硬擋、三個不同方向、審畫面的參考站。
 *
 * - 品牌設定檔 BrandConfig 由專案給（名稱、配色、logo、禁止字、同業名字、參考站）；模組不帶任何專案的品牌。
 * - designRuleHits：不叫模型、先擋——emoji、技術字（路徑、欄位名、狀態碼）、假畫面註明（示範資料、即將開放…）、
 *   商品圖 object-cover、專案禁止的字（附改法）、同業名字。命中一律 revise。
 * - 每個專案至少三個明顯不同的設計方向、不准跟上一個專案重複（directionProblems）；老闆選定一個才做。
 * - 審畫面只跟「這個專案自己挑的同行業參考站」比（reviewSystem 只放 brand.references），不拿其他專案當標準。
 */
import { CORE_RULES } from '../rules'

export interface Palette {
  bg1: string; bg2: string; text: string; sub: string; accent: string; accentText: string
  panel: string; panelBorder: string; glow: string; glow2: string; dot: string; shadow: string
}

export interface BrandConfig {
  /** 品牌名稱（人看的） */
  name: string
  /** 配色：至少要有 brand；可以再加活動風格（鍵名專案自訂） */
  palettes: Record<string, Palette> & { brand: Palette }
  /** logo：data URL 或 https 網址（畫圖時嵌進去）；沒有就不放 */
  logo?: string
  /** 字型（SVG font-family） */
  fontFamily?: string
  /** 禁止的字＋改法（例：{ word: '保證', fix: '拿掉，改成實際說明' }） */
  forbiddenWords?: { word: string; fix?: string; except?: string[] }[]
  /** 同業名字（給客人看的字一律不准出現） */
  competitors?: string[]
  /** 這個專案自己挑的同行業參考站（審畫面只跟它們比） */
  references?: { name: string; url: string; learn: string }[]
  /** 這個專案的設計方向（老闆選定的那個） */
  direction?: DesignDirection
}

export interface DesignDirection {
  name: string
  fonts: string
  colors: string
  layout: string
  imagery: string
  /** 一句話描述（給比對用） */
  summary: string
}

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u
const EMOJI_G = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]|\u{FE0F}|\u{200D}/gu
const TECH_RE = /(?:^|[\s：:（(])\/(?:api|admin|app|v\d)\/[\w-]+|\b(?:is_active|status|user_id|created_at|null|undefined|NaN)\b|\b(?:404|500)\s*(?:錯誤|error)/i
const MOCK_RE = /示範資料|即將開放|測試用|假資料|placeholder|lorem ipsum/i

export type DesignKind = 'visual' | 'page' | 'ux' | 'copy'

/** 規則面的硬擋（純函式）。texts＝要給客人看的字；code＝（可選）程式片段，抓商品圖 object-cover */
export function designRuleHits(brand: Pick<BrandConfig, 'forbiddenWords' | 'competitors'>, texts: (string | null | undefined)[], opts: { code?: string } = {}): string[] {
  const hits = new Set<string>()
  for (const t of texts) {
    if (!t) continue
    const low = t.toLowerCase()
    for (const f of brand.forbiddenWords ?? []) {
      let s = t
      for (const ex of f.except ?? []) s = s.split(ex).join('')
      if (f.word && s.includes(f.word)) hits.add(`出現「${f.word}」${f.fix ? `（${f.fix}）` : ''}`)
    }
    for (const name of brand.competitors ?? []) if (name && low.includes(name.toLowerCase())) hits.add(`出現同業名字「${name}」`)
    if (EMOJI_RE.test(t)) hits.add('有 emoji（給客人看的字一個都不要）')
    if (TECH_RE.test(t)) hits.add('出現路徑、欄位名或狀態碼這類技術字（連結要寫成有顯示文字的）')
    if (MOCK_RE.test(t)) hits.add('出現「示範資料／即將開放」這類假畫面註明')
  }
  if (opts.code && /object-cover/.test(opts.code) && /product|item|商品|品項/i.test(opts.code)) hits.add('商品圖用了 object-cover（一律 object-contain、不裁切）')
  return [...hits]
}

/** 給客人看的字：拿掉 emoji、品牌禁止的字（有例外的保留例外）、多餘空白 */
export function cleanDesignText(brand: Pick<BrandConfig, 'forbiddenWords'>, s: unknown): string {
  let t = String(s ?? '').replace(EMOJI_G, '').replace(/[\r\n\t]+/g, ' ')
  for (const f of brand.forbiddenWords ?? []) {
    if (!f.word) continue
    const keep = f.except ?? []
    keep.forEach((e, i) => { t = t.split(e).join(`\u0000${i}\u0000`) })
    t = t.split(f.word).join('')
    keep.forEach((e, i) => { t = t.split(`\u0000${i}\u0000`).join(e) })
  }
  return t.replace(/\s+/g, ' ').replace(/^[\s、，・]+|[\s、，・]+$/g, '').trim()
}

// ───────────────────────────── 設計方向 ─────────────────────────────

const grams = (s: string) => {
  const x = s.replace(/[\s。，、,.！!？?：:（）()「」]/g, '').toLowerCase()
  const out: string[] = []
  for (let i = 0; i < x.length - 1; i++) out.push(x.slice(i, i + 2))
  return out
}
export function directionSimilarity(a: Pick<DesignDirection, 'fonts' | 'colors' | 'layout' | 'imagery'>, b: Pick<DesignDirection, 'fonts' | 'colors' | 'layout' | 'imagery'>): number {
  const A = grams(`${a.fonts}${a.colors}${a.layout}${a.imagery}`), B = grams(`${b.fonts}${b.colors}${b.layout}${b.imagery}`)
  if (!A.length || !B.length) return 0
  const pool = new Map<string, number>()
  for (const g of B) pool.set(g, (pool.get(g) ?? 0) + 1)
  let hit = 0
  for (const g of A) { const n = pool.get(g) ?? 0; if (n > 0) { hit++; pool.set(g, n - 1) } }
  return (2 * hit) / (A.length + B.length)
}
export const DIRECTION_SIMILAR = 0.55
export const MIN_DIRECTIONS = 3

/** 提的方向合不合格：至少三個、彼此明顯不同、不跟上一個（或任何以前的）專案的方向重複 */
export function directionProblems(dirs: DesignDirection[], previous: DesignDirection[] = []): string[] {
  const out: string[] = []
  if (dirs.length < MIN_DIRECTIONS) out.push(`至少要提 ${MIN_DIRECTIONS} 個不同的設計方向（現在 ${dirs.length} 個）`)
  for (const d of dirs) for (const k of ['fonts', 'colors', 'layout', 'imagery'] as const) if (!String(d[k] ?? '').trim()) out.push(`方向「${d.name}」沒寫${{ fonts: '字型', colors: '色彩', layout: '版面節奏', imagery: '圖片處理' }[k]}`)
  for (let i = 0; i < dirs.length; i++) for (let j = i + 1; j < dirs.length; j++) {
    if (directionSimilarity(dirs[i], dirs[j]) >= DIRECTION_SIMILAR) out.push(`方向「${dirs[i].name}」跟「${dirs[j].name}」太像，要明顯不同`)
  }
  for (const d of dirs) for (const p of previous) if (directionSimilarity(d, p) >= DIRECTION_SIMILAR) out.push(`方向「${d.name}」跟以前專案的「${p.name}」太像，不准重複`)
  return [...new Set(out)]
}

// ───────────────────────────── 提示詞 ─────────────────────────────

export function designRulesText(brand: BrandConfig): string {
  const forb = (brand.forbiddenWords ?? []).map((f) => `「${f.word}」${f.fix ? `→${f.fix}` : ''}`).join('、')
  return `「${brand.name}」的設計規則（違反就是 revise）：
- 共同規矩：${CORE_RULES.join(' ')}
- 字：給客人看的字要短，一句講一件事，不用 emoji，不寫客套開場結尾；不出現路徑、欄位名、狀態碼、內部代號；連結寫成有顯示文字的；不寫「示範資料」「即將開放」這類註明。
${forb ? `- 禁止的字：${forb}\n` : ''}${brand.competitors?.length ? '- 不准出現任何同業名字。\n' : ''}- 商品圖一律完整顯示（不裁切）；手機、桌機都要看；深色模式的顏色要有對應。
- 品牌：logo 不改比例、不加效果；配色照品牌設定。
${brand.direction ? `- 這個專案定下的設計方向「${brand.direction.name}」：字型 ${brand.direction.fonts}；色彩 ${brand.direction.colors}；版面 ${brand.direction.layout}；圖片 ${brand.direction.imagery}。\n` : ''}- 原本沒有的東西不要自己加，要加先寫成建議。`
}

/** 審查系統提示：比對的標準只有這個專案自己的參考站（不拿其他專案當標準） */
export function reviewSystem(brand: BrandConfig): string {
  const refs = (brand.references ?? []).map((r) => `- ${r.name}（${r.url}）：學它${r.learn}`).join('\n')
  return `你是「${brand.name}」AI 團隊設計部的把關人。你收到一件要給客人看的設計產出，照規則審查，決定 pass 或 revise。
${designRulesText(brand)}
比對標準：只跟這個專案自己挑的同行業參考站比${refs ? `：\n${refs}` : '（還沒挑參考站：先請 UX 設計師挑 3～5 個，這次只照規則審）'}。不拿其他專案或其他品牌當標準；看得出是 AI 常見套版、或像別的專案就 revise。
審查原則：只挑真的會影響客人觀感、可用性或違反規則的問題；每個問題給具體改法。圖片看不清楚就說看不清楚，不要猜。
只回 JSON：{"verdict":"pass|revise","score":1到5,"issues":[{"where":"哪裡","problem":"問題","fix":"具體改法"}],"summary":"一句話結論"}`
}

export function directionsSystem(brand: BrandConfig, previous: DesignDirection[]): string {
  return `你是「${brand.name}」的設計主管。先用 frontend-design 的思路找主題（賣什麼、給誰、在什麼場合用），設計從這個行業本身的材質、用語、場景長出來，避開 AI 常見的套版（奶油底配襯線大字、黑底配螢光綠、每段淡入、01/02/03 編號）。
提出至少 ${MIN_DIRECTIONS} 個明顯不同的方向（字型、色彩、版面節奏、圖片處理都要不同），每個附一段首頁示意描述。
${previous.length ? `不准跟以前專案的方向重複：${previous.map((p) => `「${p.name}」（${p.summary}）`).join('；')}` : ''}
只回 JSON：{"directions":[{"name":"方向名","fonts":"字型","colors":"色彩","layout":"版面節奏","imagery":"圖片處理","summary":"一句話","homepage":"首頁示意"}]}`
}

export function parseJsonObject<T = Record<string, unknown>>(raw: string): T | null {
  const m = raw.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    return JSON.parse(m[0]) as T
  } catch {
    return null
  }
}
