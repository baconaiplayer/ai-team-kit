/**
 * 設計部的規則（純函式）：品牌設定檔、規則硬擋、三個不同方向、審畫面的參考站。
 *
 * - 品牌設定檔 BrandConfig 由專案給（名稱、配色、logo、禁止字、同業名字、參考站）；模組不帶任何專案的品牌。
 * - designRuleHits：不叫模型、先擋——emoji、技術字（路徑、欄位名、狀態碼）、假畫面註明（示範資料、即將開放…）、
 *   商品圖 object-cover、專案禁止的字（附改法）、同業名字。命中一律 revise。
 * - 每個專案至少三個明顯不同的設計方向、不准跟上一個專案重複（directionProblems）；老闆選定一個才做。
 * - 審畫面只跟「這個專案自己挑的同行業參考站」比（reviewSystem 只放 brand.references），不拿其他專案當標準。
 */
import { coreRules } from '../rules'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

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
const MOCK_RE = /示範資料|即將開放|測試用|假資料|placeholder|lorem ipsum|demo data|coming soon|dummy data/i

export type DesignKind = 'visual' | 'page' | 'ux' | 'copy'

/** 規則面的硬擋（純函式）。texts＝要給客人看的字；code＝（可選）程式片段，抓商品圖 object-cover */
export function designRuleHits(brand: Pick<BrandConfig, 'forbiddenWords' | 'competitors'>, texts: (string | null | undefined)[], opts: { code?: string } = {}, locale: Locale = 'zh-TW'): string[] {
  const t$ = tr(M, locale)
  const hits = new Set<string>()
  for (const t of texts) {
    if (!t) continue
    const low = t.toLowerCase()
    for (const f of brand.forbiddenWords ?? []) {
      let s = t
      for (const ex of f.except ?? []) s = s.split(ex).join('')
      if (f.word && s.includes(f.word)) hits.add(t$('hitWord', { word: f.word, fix: f.fix }))
    }
    for (const name of brand.competitors ?? []) if (name && low.includes(name.toLowerCase())) hits.add(t$('hitCompetitor', { name }))
    if (EMOJI_RE.test(t)) hits.add(t$('hitEmoji'))
    if (TECH_RE.test(t)) hits.add(t$('hitTech'))
    if (MOCK_RE.test(t)) hits.add(t$('hitMock'))
  }
  if (opts.code && /object-cover/.test(opts.code) && /product|item|商品|品項/i.test(opts.code)) hits.add(t$('hitCover'))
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
export function directionProblems(dirs: DesignDirection[], previous: DesignDirection[] = [], locale: Locale = 'zh-TW'): string[] {
  const t = tr(M, locale)
  const out: string[] = []
  if (dirs.length < MIN_DIRECTIONS) out.push(t('dirTooFew', { min: MIN_DIRECTIONS, n: dirs.length }))
  const FIELD = { fonts: 'fieldFonts', colors: 'fieldColors', layout: 'fieldLayout', imagery: 'fieldImagery' } as const
  for (const d of dirs) for (const k of ['fonts', 'colors', 'layout', 'imagery'] as const) if (!String(d[k] ?? '').trim()) out.push(t('dirMissing', { name: d.name, what: t(FIELD[k]) }))
  for (let i = 0; i < dirs.length; i++) for (let j = i + 1; j < dirs.length; j++) {
    if (directionSimilarity(dirs[i], dirs[j]) >= DIRECTION_SIMILAR) out.push(t('dirSimilar', { a: dirs[i].name, b: dirs[j].name }))
  }
  for (const d of dirs) for (const p of previous) if (directionSimilarity(d, p) >= DIRECTION_SIMILAR) out.push(t('dirRepeat', { a: d.name, b: p.name }))
  return [...new Set(out)]
}

// ───────────────────────────── 提示詞 ─────────────────────────────

export function designRulesText(brand: BrandConfig, locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  const forb = (brand.forbiddenWords ?? []).map((f) => t('forbItem', { word: f.word, fix: f.fix })).join(t('listSep'))
  const d = brand.direction
  return t('rulesText', {
    name: brand.name, core: coreRules(locale).join(' '), forb, competitors: !!brand.competitors?.length,
    direction: d ? t('directionLine', { name: d.name, fonts: d.fonts, colors: d.colors, layout: d.layout, imagery: d.imagery }) : '',
  })
}

/** 審查系統提示：比對的標準只有這個專案自己的參考站（不拿其他專案當標準） */
export function reviewSystem(brand: BrandConfig, locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  const refs = (brand.references ?? []).map((r) => t('refLine', { name: r.name, url: r.url, learn: r.learn })).join('\n')
  return t('reviewSystem', { name: brand.name, rules: designRulesText(brand, locale), refs })
}

export function directionsSystem(brand: BrandConfig, previous: DesignDirection[], locale: Locale = 'zh-TW'): string {
  const t = tr(M, locale)
  return t('directionsSystem', { name: brand.name, min: MIN_DIRECTIONS, prev: previous.map((p) => t('prevItem', { name: p.name, summary: p.summary })).join(t('problemSep')) })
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
