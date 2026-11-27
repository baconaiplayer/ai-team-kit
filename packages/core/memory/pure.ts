/**
 * 員工記憶的純函式（不碰資料庫）：去個資、挑相關的記憶、值不值得記、解析 AI 回的心得。
 *
 * scrubPii：任何東西離開專案（記憶、教訓升進模組、匯出團隊、recordWork 的一句話）都先過它——
 *   信箱、電話（台灣手機／市話、國際碼）、身分證、卡號、帳號長數字、會員編號、uuid、LINE id、單號（專案可加前綴）、
 *   網址參數、金鑰樣式、引號或冒號後的人名。換完還像個資（looksLikePii）就整則不存。
 */
import { tr, type Locale } from '../i18n'
import { M } from './messages'

export type MemoryKind = 'lesson' | 'fact' | 'preference' | 'pitfall'
export const MEMORY_KINDS: MemoryKind[] = ['lesson', 'fact', 'preference', 'pitfall']
export const MEMORY_KIND_LABEL: Record<MemoryKind, string> = { lesson: '教訓', fact: '事實', preference: '老闆偏好', pitfall: '踩過的坑' }
export const MEMORY_KIND_LABEL_EN: Record<MemoryKind, string> = { lesson: 'Lesson', fact: 'Fact', preference: 'Owner preference', pitfall: 'Pitfall' }
export function memoryKindLabel(kind: MemoryKind, locale: Locale = 'zh-TW'): string {
  return (locale === 'en' ? MEMORY_KIND_LABEL_EN : MEMORY_KIND_LABEL)[kind] ?? kind
}
export const MEMORY_MAX_CHARS = 200
/** 規劃時最多放幾則 */
export const MEMORY_PICK = 8
/** 一位員工最多幾則有效（每週整理時多的封存） */
export const MEMORY_ACTIVE_CAP = 60

// ───────────────────────────── 個資 ─────────────────────────────

export interface ScrubOptions {
  /** 專案的單號前綴（例：['ORD', 'INV']）：後面接 4 位以上數字就換成 [單號] */
  orderPrefixes?: string[]
  /** 換上去的記號用哪種語言（預設 zh-TW：[信箱]；en：[email]） */
  locale?: Locale
}

/** 英文版的記號 */
const TOKEN_EN: Record<string, string> = {
  '[金鑰]': '[key]', '[連線字串]': '[connection string]', '[參數]': '[param]', '[信箱]': '[email]', '[編號]': '[id]',
  '[身分證]': '[national id]', '[電話]': '[phone]', '[卡號]': '[card]', '[會員]': '[member]', '[單號]': '[order no]', '[某人]': '[someone]',
}
const tokenEn = (to: string) => Object.entries(TOKEN_EN).reduce((s, [zh, en]) => s.split(zh).join(en), to)

const BASE_RULES: { re: RegExp; to: string }[] = [
  // 金鑰樣式（先換，免得被當成長數字或網址）
  { re: /\bsk-[A-Za-z0-9_-]{16,}/g, to: '[金鑰]' },
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g, to: '[金鑰]' },
  { re: /\bAKIA[0-9A-Z]{12,}/g, to: '[金鑰]' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, to: '[金鑰]' },
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)?/g, to: '[金鑰]' },
  { re: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/g, to: 'Bearer [金鑰]' },
  { re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@\S+/gi, to: '[連線字串]' },
  // 網址參數：?a=1&b=2 → ?a=[參數]&b=[參數]
  { re: /([?&][A-Za-z0-9_.-]+)=[^&\s#]+/g, to: '$1=[參數]' },
  { re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, to: '[信箱]' },
  { re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, to: '[編號]' },
  { re: /\bU[0-9a-f]{32}\b/gi, to: '[LINE]' },
  { re: /\b[A-Z][12]\d{8}\b/g, to: '[身分證]' },
  { re: /(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}/g, to: '[電話]' },
  { re: /\+\d{1,3}[-\s]?\d{2,4}[-\s]?\d{3,4}[-\s]?\d{3,4}/g, to: '[電話]' },
  { re: /\b0\d{1,2}-\d{6,8}\b/g, to: '[電話]' },
  { re: /\b(?:\d[ -]?){13,19}\b/g, to: '[卡號]' },
  { re: /#\s?\d{6,}/g, to: '[會員]' },
]

const TAIL_RULES: { re: RegExp; to: string }[] = [
  { re: /\d{6,}/g, to: '[編號]' },
  // 引號裡的名字：客人「小明」、會員『阿華』
  { re: /(會員|玩家|客人|客戶|買家|賣家|用戶|使用者|暱稱|收件人|聯絡人)\s*[「『"“][^」』"”]{1,20}[」』"”]/g, to: '$1[某人]' },
  // 冒號後的名字：收件人：王小明
  { re: /(收件人|姓名|本名|聯絡人)\s*[:：]\s*[一-鿿]{2,4}/g, to: '$1：[某人]' },
  // 英文：customer "Alice"、recipient: John Smith
  { re: /\b(member|player|customer|client|buyer|seller|user|nickname|recipient|contact)\s*["“'‘][^"”'’]{1,20}["”'’]/gi, to: '$1 [某人]' },
  { re: /\b(recipient|full name|real name|contact|name)\s*:\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}/g, to: '$1: [某人]' },
]

function orderRule(prefixes: string[]): { re: RegExp; to: string } | null {
  const ps = prefixes.map((p) => p.trim()).filter((p) => /^[A-Za-z]{1,8}$/.test(p))
  if (!ps.length) return null
  return { re: new RegExp(`\\b(?:${ps.join('|')})[-#]?\\d{4,}\\b`, 'gi'), to: '[單號]' }
}

/** 把個資換成記號，回換過的字＋換了幾處 */
export function scrubPii(text: string, o: ScrubOptions = {}): { text: string; hits: number } {
  let out = String(text ?? '')
  let hits = 0
  const order = orderRule(o.orderPrefixes ?? [])
  const rules = [...BASE_RULES, ...(order ? [order] : []), ...TAIL_RULES]
  const en = o.locale === 'en'
  for (const r of rules) {
    const to = en ? tokenEn(r.to) : r.to
    out = out.replace(r.re, (...m) => {
      hits++
      return to.replace('$1', String(m[1] ?? ''))
    })
  }
  return { text: out, hits }
}

/** 換過之後還像個資（漏網的信箱、長串數字、LINE id、金鑰）＝不存 */
export function looksLikePii(text: string): boolean {
  return (
    /@[\w-]+\.[a-z]/i.test(text) ||
    /\d{6,}/.test(text) ||
    /\bU[0-9a-f]{20,}/i.test(text) ||
    /09\d{2}\D?\d{3}\D?\d{3}/.test(text) ||
    /\bsk-[A-Za-z0-9]{10,}/.test(text) ||
    /\beyJ[A-Za-z0-9_-]{8,}\./.test(text)
  )
}

/** 正規化成要存的那句（空白收斂、去頭尾符號、截 200 字） */
export function normalizeMemoryText(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').replace(/^[\s\-•*、。，]+|[\s\-•*、，]+$/g, '').trim().slice(0, MEMORY_MAX_CHARS)
}

/** 存之前的總檢查：回 { ok, text }；不合格回原因 */
export function prepareMemoryText(raw: string, o: ScrubOptions = {}): { ok: true; text: string; scrubbed: number } | { ok: false; reason: 'too_short' | 'pii' | 'empty_after_scrub' } {
  const s = scrubPii(normalizeMemoryText(raw), o)
  const text = normalizeMemoryText(s.text)
  if (text.length < 4) return { ok: false, reason: 'too_short' }
  if (looksLikePii(text)) return { ok: false, reason: 'pii' }
  const stripped = text.replace(/\[[^\]]+\]/g, '').replace(/[^\p{L}\p{N}]/gu, '')
  if (stripped.length < 4) return { ok: false, reason: 'empty_after_scrub' }
  return { ok: true, text, scrubbed: s.hits }
}

/** 一句話（recordWork 的 summary、對外的摘要）用：去個資，換完還像個資就整句換成安全的字 */
export function safeSummary(text: string, fallback?: string, o: ScrubOptions = {}): { text: string; scrubbed: number; dropped: boolean } {
  const s = scrubPii(String(text ?? ''), o)
  if (looksLikePii(s.text)) return { text: fallback ?? tr(M, o.locale ?? 'zh-TW')('piiDropped'), scrubbed: s.hits, dropped: true }
  return { text: s.text, scrubbed: s.hits, dropped: false }
}

// ───────────────────────────── 比對 ─────────────────────────────

/** 字串拆成比對用的詞：中日文兩字一組、英數單字（3 字以上）、底線拆開的代號 */
export function keywordSet(...parts: (string | null | undefined)[]): Set<string> {
  const out = new Set<string>()
  for (const p of parts) {
    const s = String(p ?? '').toLowerCase()
    for (const w of s.split(/[^a-z0-9]+/)) if (w.length >= 3) out.add(w)
    for (const seg of s.match(/[㐀-鿿぀-ヿ]+/g) ?? []) {
      if (seg.length === 1) continue
      for (let i = 0; i < seg.length - 1; i++) out.add(seg.slice(i, i + 2))
    }
  }
  return out
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n
}

/** 兩句像不像：兩字組重疊佔短的那句的比例 */
export function textSimilarity(a: string, b: string): number {
  const A = keywordSet(a), B = keywordSet(b)
  const m = Math.min(A.size, B.size)
  if (!m) return a.trim() === b.trim() ? 1 : 0
  return overlap(A, B) / m
}

export interface MemoryLike {
  id: number
  kind: MemoryKind
  text: string
  tags: string[] | null
  weight: number | string
  uses: number
  created_at: string
  last_used_at: string | null
}

export type TaskForMatch = { type: string; title: string; ref_type?: string | null }

const DAY = 86_400_000

export function memoryRelevance(m: Pick<MemoryLike, 'text' | 'tags'>, task: TaskForMatch): number {
  const tags = (m.tags ?? []).map((t) => t.toLowerCase())
  let rel = 0
  if (tags.includes(task.type.toLowerCase())) rel += 3
  if (task.ref_type && tags.includes(task.ref_type.toLowerCase())) rel += 1
  const tk = keywordSet(task.title, task.type.replace(/_/g, ' '))
  rel += Math.min(3, overlap(tk, keywordSet(m.text, tags.join(' '))) * 0.5)
  return rel
}

/** 挑最相關的幾則：相關的照分數排；相關的不到 3 則，補權重高的「老闆偏好／踩過的坑」到 3 則 */
export function selectMemories<T extends MemoryLike>(rows: T[], task: TaskForMatch, opts: { limit?: number; now?: number } = {}): T[] {
  const limit = opts.limit ?? MEMORY_PICK
  const now = opts.now ?? Date.now()
  const base = (m: T) => {
    const age = Math.max(0, now - Date.parse(m.last_used_at ?? m.created_at)) / DAY
    return Math.min(3, Number(m.weight) || 1) * 0.6 + Math.exp(-age / 45) + Math.min(1, (m.uses ?? 0) / 10) * 0.3
  }
  const scored = rows.map((m) => ({ m, rel: memoryRelevance(m, task), base: base(m) }))
  const rel = scored.filter((x) => x.rel > 0).sort((a, b) => b.rel * 2 + b.base - (a.rel * 2 + a.base) || b.m.id - a.m.id)
  const picked = rel.slice(0, limit).map((x) => x.m)
  if (picked.length < 3) {
    picked.push(
      ...scored
        .filter((x) => x.rel === 0 && (x.m.kind === 'preference' || x.m.kind === 'pitfall'))
        .sort((a, b) => b.base - a.base || b.m.id - a.m.id)
        .slice(0, 3 - picked.length)
        .map((x) => x.m),
    )
  }
  return picked
}

export function memoryKeepScore(m: MemoryLike, now = Date.now()): number {
  const age = Math.max(0, now - Date.parse(m.last_used_at ?? m.created_at)) / DAY
  return (Number(m.weight) || 1) + Math.min(2, (m.uses ?? 0) / 5) + Math.exp(-age / 60) * 2
}

/** 超過上限要封存哪幾則 */
export function overCap(rows: MemoryLike[], cap = MEMORY_ACTIVE_CAP, now = Date.now()): number[] {
  if (rows.length <= cap) return []
  return [...rows].sort((a, b) => memoryKeepScore(a, now) - memoryKeepScore(b, now) || a.id - b.id).slice(0, rows.length - cap).map((m) => m.id)
}

// ───────────────────────────── 值不值得記 ─────────────────────────────

export type NotableInput = {
  outcome: string
  summary?: string
  attempts?: number
  lastError?: string | null
  result?: Record<string, unknown> | null
  escalations?: { reason?: string; to?: string }[] | null
}

export type NotableReason = 'rerouted' | 'needed_tool' | 'handed' | 'failed_then_ok' | 'tool_built' | 'not_owner_matter' | 'check_blocked'

export function notableReasons(i: NotableInput): NotableReason[] {
  const out: NotableReason[] = []
  const r = i.result ?? {}
  if (i.outcome === 'blocked_cto') out.push('needed_tool')
  if (i.outcome === 'handed') out.push('handed')
  if (i.outcome === 'done') {
    if (r.not_owner_matter) out.push('not_owner_matter')
    if (r.blocked_by_check) out.push('check_blocked')
    if ((i.attempts ?? 1) > 1 && i.lastError) out.push('failed_then_ok')
    if ((i.escalations ?? []).some((e) => e.reason === 'no_tool')) out.push('tool_built')
    if ((i.escalations ?? []).some((e) => e.reason === 'delegated' || e.reason === 'rerouted')) out.push('rerouted')
  }
  return [...new Set(out)]
}

const cut = (s: string | null | undefined, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** 不叫 AI 時寫的那一則（每個原因一句；最多 2 則） */
export function ruleLessons(task: { type: string; title: string }, reasons: NotableReason[], i: NotableInput, locale: Locale = 'zh-TW'): { kind: MemoryKind; text: string }[] {
  const msg = tr(M, locale)
  const t = cut(task.title, 40)
  const out: { kind: MemoryKind; text: string }[] = []
  for (const r of reasons) {
    if (r === 'needed_tool') out.push({ kind: 'pitfall', text: msg('lNeededTool', { t, s: cut(i.summary, 60) }) })
    else if (r === 'handed') out.push({ kind: 'lesson', text: msg('lHanded', { t }) })
    else if (r === 'not_owner_matter') out.push({ kind: 'preference', text: msg('lNotOwner', { t }) })
    else if (r === 'check_blocked') out.push({ kind: 'pitfall', text: msg('lCheckBlocked', { t, s: cut(i.summary, 60) }) })
    else if (r === 'failed_then_ok') out.push({ kind: 'pitfall', text: msg('lFailedThenOk', { t, e: cut(i.lastError, 60) }) })
    else if (r === 'tool_built') out.push({ kind: 'fact', text: msg('lToolBuilt', { t }) })
    else if (r === 'rerouted') out.push({ kind: 'lesson', text: msg('lRerouted', { t }) })
    if (out.length >= 2) break
  }
  return out
}

/** 解析 AI 回的學到的事（{"memories":[{kind,text,tags}]}），最多 2 則 */
export function parseLearned(raw: string): { kind: MemoryKind; text: string; tags: string[] }[] {
  let j: unknown
  try { j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') } catch { return [] }
  const arr = (j as { memories?: unknown })?.memories
  if (!Array.isArray(arr)) return []
  const out: { kind: MemoryKind; text: string; tags: string[] }[] = []
  for (const x of arr) {
    const o = x as { kind?: unknown; text?: unknown; tags?: unknown }
    const kind = MEMORY_KINDS.includes(o.kind as MemoryKind) ? (o.kind as MemoryKind) : 'lesson'
    const text = typeof o.text === 'string' ? o.text : ''
    if (text.trim().length < 4) continue
    const tags = Array.isArray(o.tags) ? o.tags.map((t) => String(t).toLowerCase().slice(0, 40)).filter(Boolean).slice(0, 5) : []
    out.push({ kind, text, tags })
    if (out.length >= 2) break
  }
  return out
}

/** 兩份參數哪幾個欄位不一樣（記「老闆改了什麼」用） */
export function changedKeys(a: unknown, b: unknown): string[] {
  const A = a && typeof a === 'object' ? (a as Record<string, unknown>) : {}
  const B = b && typeof b === 'object' ? (b as Record<string, unknown>) : {}
  return [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((k) => JSON.stringify(A[k]) !== JSON.stringify(B[k]))
}
