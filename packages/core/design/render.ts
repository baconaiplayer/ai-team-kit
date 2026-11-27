/**
 * 設計素材畫圖：預設是零依賴的 SVG（不花錢、不連外、測試好驗），版面照 layout.ts、配色照品牌設定檔。
 * 要 PNG／WebP 的專案自己注入 DesignRenderer（例：satori＋sharp），介面一樣。
 * 商品圖白底、完整顯示（preserveAspectRatio meet，不裁切）。
 */
import { DESIGN_TEMPLATES, TEXT_SPEC, productArea, productSlots, type RenderSpec } from './layout'
import type { BrandConfig, Palette } from './rules'

export interface RenderedDesign {
  mime: string
  /** SVG 是字串；其他格式是 base64 */
  data: string
  width: number
  height: number
}

export type DesignRenderer = (spec: RenderSpec, brand: BrandConfig) => Promise<RenderedDesign>

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function text(x: number, y: number, s: string, fs: number, fill: string, font: string, weight = 700, anchor: 'start' | 'middle' = 'start') {
  return s ? `<text x="${x}" y="${y}" font-family="${esc(font)}" font-size="${fs}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" dominant-baseline="hanging">${esc(s)}</text>` : ''
}

export const svgRenderer: DesignRenderer = async (spec, brand) => {
  const p: Palette = brand.palettes[spec.style] ?? brand.palettes.brand
  const { w, h } = DESIGN_TEMPLATES[spec.template]
  const ts = TEXT_SPEC[spec.template]
  const font = brand.fontFamily ?? 'Noto Sans TC, sans-serif'
  const center = spec.template === 'event_hero' || spec.template === 'square' || spec.template === 'ig'
  const x = center ? Math.round(w / 2) : 64
  const anchor = center ? 'middle' : 'start'
  const parts: string[] = []
  parts.push(`<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.bg1}"/><stop offset="1" stop-color="${p.bg2}"/></linearGradient>`)
  parts.push(`<radialGradient id="g1" cx="0.8" cy="0.2" r="0.6"><stop offset="0" stop-color="${p.glow}"/><stop offset="1" stop-color="${p.glow}" stop-opacity="0"/></radialGradient>`)
  parts.push(`<pattern id="dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="2" fill="${p.dot}"/></pattern></defs>`)
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bg)"/><rect width="${w}" height="${h}" fill="url(#g1)"/><rect width="${w}" height="${h}" fill="url(#dots)"/>`)
  let y = spec.template === 'banner' ? 70 : spec.template === 'notice' ? 90 : 110
  if (spec.kicker) {
    const kw = Math.round(spec.kicker.length * ts.kickerFs * 1.05 + 40)
    const kx = center ? Math.round(w / 2 - kw / 2) : x
    parts.push(`<rect x="${kx}" y="${y - 8}" width="${kw}" height="${ts.kickerFs + 20}" rx="${(ts.kickerFs + 20) / 2}" fill="${p.accent}"/>`)
    parts.push(text(center ? Math.round(w / 2) : x + 20, y + 2, spec.kicker, ts.kickerFs, p.accentText, font, 800, anchor))
    y += ts.kickerFs + 36
  }
  parts.push(text(x, y, spec.title, ts.titleFs, p.text, font, 900, anchor))
  y += ts.titleFs + 18
  if (spec.subtitle) { parts.push(text(x, y, spec.subtitle, ts.subFs, p.sub, font, 700, anchor)); y += ts.subFs + 16 }
  for (const b of spec.body) { parts.push(text(x, y, b, ts.bodyFs, p.sub, font, 500, anchor)); y += ts.bodyFs + 12 }
  if (spec.images.length) {
    const area = productArea(spec.template, w, h)
    for (const s of productSlots(spec.images.length, area).map((sl, i) => ({ sl, url: spec.images[i] })).sort((a, b) => a.sl.z - b.sl.z)) {
      const { sl, url } = s
      parts.push(`<g transform="rotate(${sl.rotate} ${sl.x + sl.size / 2} ${sl.y + sl.size / 2})"><rect x="${sl.x}" y="${sl.y}" width="${sl.size}" height="${sl.size}" rx="24" fill="#ffffff" stroke="${p.panelBorder}"/>`
        + `<image href="${esc(url)}" x="${sl.x + 12}" y="${sl.y + 12}" width="${sl.size - 24}" height="${sl.size - 24}" preserveAspectRatio="xMidYMid meet"/></g>`)
    }
  }
  const bottom = h - (spec.template === 'banner' ? 70 : 110)
  if (spec.period) parts.push(text(x, bottom - ts.bodyFs - 24, spec.period, spec.template === 'banner' ? 24 : ts.bodyFs, p.sub, font, 600, anchor))
  if (spec.cta) {
    const cw = Math.round(spec.cta.length * ts.ctaFs * 1.05 + 64)
    const cx = center ? Math.round(w / 2 - cw / 2) : x
    parts.push(`<rect x="${cx}" y="${bottom}" width="${cw}" height="${ts.ctaFs + 32}" rx="${(ts.ctaFs + 32) / 2}" fill="${p.accent}"/>`)
    parts.push(text(center ? Math.round(w / 2) : x + 32, bottom + 16, spec.cta, ts.ctaFs, p.accentText, font, 800, anchor))
  }
  if (spec.logo && brand.logo) parts.push(`<image href="${esc(brand.logo)}" x="${w - 200}" y="24" width="170" height="60" preserveAspectRatio="xMaxYMid meet"/>`)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`
  return { mime: 'image/svg+xml', data: svg, width: w, height: h }
}
