/**
 * 設計素材的版面（純函式）：五種模板、一行一句塞不下就縮字數、商品圖位置。配色來自專案的品牌設定檔。
 *
 *   首頁 banner 1200×400｜活動主視覺 750×1000｜社群方圖 1080×1080｜IG 直式 1080×1350｜公告圖 1200×630
 * 圖上的字一律一行、字級固定，塞不下就縮字數（去註記 → 在自然邊界砍 → 最後才「…」）。
 */
import { cleanDesignText, type BrandConfig } from './rules'
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export type DesignTemplate = 'banner' | 'event_hero' | 'square' | 'ig' | 'notice'

export const DESIGN_TEMPLATES: Record<DesignTemplate, { label: string; labelEn: string; w: number; h: number }> = {
  banner: { label: '首頁 banner', labelEn: 'Homepage banner', w: 1200, h: 400 },
  event_hero: { label: '活動主視覺', labelEn: 'Event hero', w: 750, h: 1000 },
  square: { label: '社群方圖', labelEn: 'Social square', w: 1080, h: 1080 },
  ig: { label: 'IG 直式', labelEn: 'Instagram portrait', w: 1080, h: 1350 },
  notice: { label: '公告圖', labelEn: 'Announcement image', w: 1200, h: 630 },
}
/** 模板名稱（照語言） */
export const templateLabel = (t: DesignTemplate, locale: Locale = 'zh-TW') => (locale === 'en' ? DESIGN_TEMPLATES[t].labelEn : DESIGN_TEMPLATES[t].label)

export const TEXT_SPEC: Record<DesignTemplate, { titleFs: number; titleMax: number; subFs: number; subMax: number; bodyFs: number; bodyMax: number; bodyLines: number; kickerFs: number; ctaFs: number }> = {
  banner: { titleFs: 64, titleMax: 600, subFs: 30, subMax: 600, bodyFs: 24, bodyMax: 600, bodyLines: 0, kickerFs: 24, ctaFs: 26 },
  event_hero: { titleFs: 70, titleMax: 670, subFs: 32, subMax: 650, bodyFs: 27, bodyMax: 580, bodyLines: 3, kickerFs: 26, ctaFs: 32 },
  square: { titleFs: 80, titleMax: 960, subFs: 38, subMax: 940, bodyFs: 32, bodyMax: 860, bodyLines: 2, kickerFs: 30, ctaFs: 36 },
  ig: { titleFs: 86, titleMax: 960, subFs: 40, subMax: 940, bodyFs: 34, bodyMax: 860, bodyLines: 3, kickerFs: 32, ctaFs: 40 },
  notice: { titleFs: 58, titleMax: 1060, subFs: 30, subMax: 1060, bodyFs: 30, bodyMax: 1000, bodyLines: 4, kickerFs: 24, ctaFs: 26 },
}
export const NOTICE_WITH_IMAGE_MAX = 680

export interface RenderInput {
  template?: string
  size?: string
  style?: string
  title?: string
  subtitle?: string
  kicker?: string
  body?: string[]
  cta?: string
  period?: string
  logo?: boolean
  image_urls?: string[]
}

export interface RenderSpec {
  template: DesignTemplate
  style: string
  w: number
  h: number
  title: string
  subtitle: string
  kicker: string
  body: string[]
  cta: string
  period: string
  logo: boolean
  images: string[]
  shortened: { from: string; to: string }[]
}

function charW(ch: string): number {
  const c = ch.codePointAt(0) ?? 0
  if (c === 0x20) return 0.3
  if (c < 0x80) return /[A-Z0-9]/.test(ch) ? 0.64 : /[a-z]/.test(ch) ? 0.56 : 0.4
  return 1.0
}
export function textWidthEm(s: string): number { let w = 0; for (const ch of s) w += charW(ch); return w * 1.04 }
export function fitsLine(s: string, maxPx: number, fs: number): boolean { return textWidthEm(s) * fs <= maxPx }

export function fitOneLine(s: string, maxPx: number, fs: number): string {
  const budget = maxPx / fs
  let t = s.replace(/\s+/g, ' ').trim()
  if (textWidthEm(t) <= budget) return t
  t = t.replace(/[【[][^】\]]*[】\]]/g, '').replace(/[（(][^）)]*[）)]/g, '').replace(/[~～]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (textWidthEm(t) <= budget) return t
  const cuts: number[] = []
  for (let i = 1; i < t.length; i++) if (/[\s・／/：:！？!?、，]/.test(t[i])) cuts.push(i)
  for (const c of cuts.reverse()) {
    const head = t.slice(0, c).replace(/[\s・／/：:！？!?、，]+$/, '')
    if (head.length >= 4 && textWidthEm(head) <= budget) return head
  }
  let out = '', w = 0
  for (const ch of t) { const cw = charW(ch) * 1.04; if (w + cw > budget - 1.1) break; out += ch; w += cw }
  return `${out.replace(/[\s，、。！？!?～~・]+$/, '')}…`
}

export function templateFromSize(size: string | undefined | null): DesignTemplate | null {
  const m = String(size ?? '').match(/(\d{3,4})\s*[×xX*＊]\s*(\d{3,4})/)
  if (!m) return null
  const w = Number(m[1]), h = Number(m[2])
  let best: DesignTemplate | null = null, bestScore = Infinity
  for (const [k, t] of Object.entries(DESIGN_TEMPLATES) as [DesignTemplate, { w: number; h: number }][]) {
    const score = Math.abs(Math.log((w / h) / (t.w / t.h))) * 4 + Math.abs(Math.log(w / t.w))
    if (score < bestScore) { bestScore = score; best = k }
  }
  return best
}

const ALIASES: Record<string, DesignTemplate> = {
  banner: 'banner', 首頁: 'banner', 輪播: 'banner', event_hero: 'event_hero', hero: 'event_hero', poster: 'event_hero', 主視覺: 'event_hero', 海報: 'event_hero',
  square: 'square', 方圖: 'square', 社群: 'square', ig: 'ig', instagram: 'ig', notice: 'notice', announcement: 'notice', og: 'notice', 公告: 'notice', 分享圖: 'notice',
  home: 'banner', carousel: 'banner', social: 'square', share: 'notice',
}
export function templateOf(name: string | undefined | null): DesignTemplate | null {
  const s = String(name ?? '').trim().toLowerCase()
  if (!s) return null
  if (s in ALIASES) return ALIASES[s]
  for (const [k, v] of Object.entries(ALIASES)) if (s.includes(k)) return v
  return null
}

export function normalizeRenderInput(brand: BrandConfig, input: RenderInput, locale: Locale = 'zh-TW'): RenderSpec {
  const template = templateOf(input.template) ?? templateFromSize(input.size) ?? 'banner'
  const { w, h } = DESIGN_TEMPLATES[template]
  const style = input.style && brand.palettes[input.style] ? input.style : 'brand'
  const ts = TEXT_SPEC[template]
  const shortened: { from: string; to: string }[] = []
  const fit = (raw: unknown, maxPx: number, fs: number) => {
    const c = cleanDesignText(brand, raw)
    if (!c) return ''
    const out = fitOneLine(c, maxPx, fs)
    if (out !== c) shortened.push({ from: c, to: out })
    return out
  }
  const images = (input.image_urls ?? []).filter((u) => /^(https:|data:image\/)/.test(u)).slice(0, 4)
  const narrow = template === 'notice' && images.length > 0
  const title = fit(input.title, narrow ? NOTICE_WITH_IMAGE_MAX : ts.titleMax, ts.titleFs)
  if (!title) throw new Error(tr(M, locale)('noTitle'))
  return {
    template, style, w, h, title,
    subtitle: fit(input.subtitle, narrow ? NOTICE_WITH_IMAGE_MAX : ts.subMax, ts.subFs),
    kicker: fit(input.kicker, 360, ts.kickerFs),
    body: (input.body ?? []).map((b) => fit(b, narrow ? NOTICE_WITH_IMAGE_MAX - 40 : ts.bodyMax, ts.bodyFs)).filter(Boolean).slice(0, ts.bodyLines),
    cta: fit(input.cta, template === 'banner' || template === 'notice' ? 420 : Math.round(ts.subMax * 0.8), ts.ctaFs),
    period: fit(input.period, template === 'banner' ? 320 : 560, template === 'banner' ? 24 : ts.bodyFs),
    logo: input.logo !== false && !!brand.logo,
    images,
    shortened,
  }
}

export type Slot = { x: number; y: number; size: number; rotate: number; z: number }

export function productSlots(n: number, area: { x: number; y: number; w: number; h: number }): Slot[] {
  const cx = area.x + area.w / 2, cy = area.y + area.h / 2
  if (n <= 0) return []
  if (n === 1) { const s = Math.round(Math.min(area.w, area.h) * 0.98); return [{ x: Math.round(cx - s / 2), y: Math.round(cy - s / 2), size: s, rotate: 0, z: 1 }] }
  if (n === 2) {
    const s = Math.round(Math.min(area.w * 0.54, area.h * 0.86)), gap = Math.round(s * 0.86)
    return [
      { x: Math.round(cx - gap / 2 - s / 2), y: Math.round(cy - s / 2 + s * 0.04), size: s, rotate: -4, z: 1 },
      { x: Math.round(cx + gap / 2 - s / 2), y: Math.round(cy - s / 2 - s * 0.04), size: s, rotate: 4, z: 2 },
    ]
  }
  if (n === 3) {
    const big = Math.round(Math.min(area.w * 0.46, area.h * 0.92)), small = Math.round(big * 0.78), off = Math.round(big * 0.62)
    return [
      { x: Math.round(cx - off - small / 2), y: Math.round(cy - small / 2 + big * 0.06), size: small, rotate: -7, z: 1 },
      { x: Math.round(cx + off - small / 2), y: Math.round(cy - small / 2 + big * 0.06), size: small, rotate: 7, z: 1 },
      { x: Math.round(cx - big / 2), y: Math.round(cy - big / 2), size: big, rotate: 0, z: 3 },
    ]
  }
  const s = Math.round(Math.min(area.w * 0.47, area.h * 0.485)), g = Math.round(s * 0.05)
  const x0 = Math.round(cx - s - g / 2), y0 = Math.round(cy - s - g / 2)
  return [0, 1, 2, 3].map((i) => ({ x: x0 + (i % 2) * (s + g), y: y0 + Math.floor(i / 2) * (s + g), size: s, rotate: 0, z: 1 }))
}

export function productArea(t: DesignTemplate, w: number, h: number): { x: number; y: number; w: number; h: number } {
  switch (t) {
    case 'banner': return { x: 700, y: 28, w: 470, h: h - 56 }
    case 'notice': return { x: 790, y: 120, w: 370, h: 400 }
    case 'event_hero': return { x: 40, y: 330, w: w - 80, h: 380 }
    case 'square': return { x: 60, y: 400, w: w - 120, h: 420 }
    case 'ig': return { x: 60, y: 430, w: w - 120, h: 560 }
  }
}
