/**
 * 決定紀錄：老闆定下的長期規則，一個決定一個檔，放專案 repo 的 decisions/（manifest 列為專案狀態，升級不動）。
 *
 *   decisions/2026-11-12-check-output.md
 *   ---
 *   date: 2026-11-12
 *   code: check-output
 *   rule: 對外產出送出前一定要對照現況檢查
 *   why: 老闆原話放這裡
 *   scope: generic            # generic＝其他專案也適用（學習循環會升進模組）｜project
 *   applies_to: [pm, ops_pm, tag:notice]   # 員工 id、或 tag:<任務類型或關鍵字>；空＝全員
 *   priority: 8               # 1～10
 *   superseded_by: ""         # 被哪個 code 取代；有值＝不讀
 *   check:                    # 讓這條規則變成自動檢查（checkOutput 讀）
 *     forbid: [還沒開放, 保證]
 *     regex: ["第\\s*\\d+\\s*期開放"]
 *     kinds: [notice, post]   # 只檢查這幾種產出；空＝全部
 *   ---
 *   （正文：補充說明，人看的）
 *
 * 讀：loadDecisions(dir) 讀全部、丟掉被取代的；selectDecisions 照員工與任務挑（指定給這位或對到 tag 的優先，再補全員最重要的）。
 * 格式只用簡單的 YAML 子集（key: value、[a, b]、- 項目、一層巢狀的 check:），解析在這裡寫，不引套件。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskForMatch } from './pure'
import { getLocale, tr, type Locale } from '../i18n'
import { M } from './messages'

export interface DecisionCheck {
  forbid: string[]
  regex: string[]
  kinds: string[]
}

export interface TeamDecision {
  file: string
  date: string
  code: string
  rule: string
  why: string
  scope: 'generic' | 'project'
  appliesTo: string[]
  priority: number
  supersededBy: string | null
  check: DecisionCheck | null
  body: string
}

/** 規劃時最多放幾條 */
export const DECISION_PICK = 6
/** 全員適用、優先度 9 以上固定留的位子 */
export const DECISION_GLOBAL_RESERVED = 2

function unquote(s: string): string {
  const t = s.trim()
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    const inner = t.slice(1, -1)
    return t.startsWith('"') ? inner.replace(/\\(["\\])/g, '$1') : inner
  }
  return t
}

function parseInlineList(s: string): string[] {
  const t = s.trim()
  if (!t.startsWith('[') || !t.endsWith(']')) return t ? [unquote(t)] : []
  const inner = t.slice(1, -1)
  const out: string[] = []
  let cur = ''
  let q: string | null = null
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (q) {
      if (c === '\\' && q === '"' && i + 1 < inner.length) { cur += c + inner[++i]; continue }
      if (c === q) q = null
      cur += c
    } else if (c === '"' || c === "'") { q = c; cur += c }
    else if (c === ',') { if (cur.trim()) out.push(unquote(cur)); cur = '' }
    else cur += c
  }
  if (cur.trim()) out.push(unquote(cur))
  return out
}

/** 解析 front matter（簡單 YAML 子集：key: value、[a, b]、底下一層的 - 項目或 k: v） */
export function parseFrontMatter(text: string): { data: Record<string, unknown>; body: string } {
  const m = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!m) return { data: {}, body: text }
  const data: Record<string, unknown> = {}
  let block: string | null = null // 值空白的頂層 key：底下是清單或一層物件
  let subList: { obj: Record<string, unknown>; key: string } | null = null
  const value = (v: string): unknown => (v.trim().startsWith('[') ? parseInlineList(v) : unquote(v))
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const indent = raw.length - raw.trimStart().length
    const line = raw.trim().replace(/\s+#[^"']*$/, '')
    const item = line.match(/^-\s+(.*)$/)
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/)
    if (indent === 0) {
      subList = null
      block = null
      if (!kv) continue
      if (kv[2] === '') { block = kv[1]; data[kv[1]] = null; continue }
      data[kv[1]] = value(kv[2])
      continue
    }
    if (!block) continue
    if (item) {
      if (subList) { (subList.obj[subList.key] as string[]).push(unquote(item[1])); continue }
      if (data[block] === null) data[block] = []
      if (Array.isArray(data[block])) (data[block] as string[]).push(unquote(item[1]))
      continue
    }
    if (kv) {
      if (data[block] === null || Array.isArray(data[block])) data[block] = {}
      const obj = data[block] as Record<string, unknown>
      if (kv[2] === '') { obj[kv[1]] = []; subList = { obj, key: kv[1] }; continue }
      subList = null
      obj[kv[1]] = value(kv[2])
    }
  }
  return { data, body: m[2].trim() }
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean) : typeof v === 'string' && v.trim() ? [v.trim()] : [])

/** 一個檔 → 一條決定；格式不對回 null＋原因 */
export function parseDecision(file: string, text: string, locale: Locale = getLocale()): { decision: TeamDecision | null; error?: string } {
  const msg = tr(M, locale)
  const { data, body } = parseFrontMatter(text)
  const rule = String(data.rule ?? '').trim()
  if (rule.length < 4) return { decision: null, error: msg('decRule', { file }) }
  const date = String(data.date ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { decision: null, error: msg('decDate', { file }) }
  const code = String(data.code ?? file.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '')).trim()
  const pr = Math.round(Number(data.priority ?? 5))
  let check: DecisionCheck | null = null
  const c = data.check
  if (c && typeof c === 'object' && !Array.isArray(c)) {
    const co = c as Record<string, unknown>
    check = { forbid: asList(co.forbid), regex: asList(co.regex), kinds: asList(co.kinds).map((k) => k.toLowerCase()) }
    for (const r of check.regex) {
      try { new RegExp(r) } catch { return { decision: null, error: msg('decRegex', { file, r }) } }
    }
    if (!check.forbid.length && !check.regex.length) check = null
  }
  const sup = String(data.superseded_by ?? '').trim()
  return {
    decision: {
      file, date, code, rule,
      why: String(data.why ?? '').trim(),
      scope: data.scope === 'generic' ? 'generic' : 'project',
      appliesTo: asList(data.applies_to),
      priority: Number.isFinite(pr) ? Math.min(10, Math.max(1, pr)) : 5,
      supersededBy: sup || null,
      check,
      body,
    },
  }
}

/** 讀一個資料夾的決定；被取代的（superseded_by 有值）不讀。回 decisions＋格式錯的清單 */
export function loadDecisions(dir: string, locale: Locale = getLocale()): { decisions: TeamDecision[]; errors: string[]; superseded: string[] } {
  let files: string[] = []
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort()
  } catch {
    return { decisions: [], errors: [], superseded: [] }
  }
  const decisions: TeamDecision[] = []
  const errors: string[] = []
  const superseded: string[] = []
  for (const f of files) {
    const r = parseDecision(f, readFileSync(join(dir, f), 'utf8'), locale)
    if (!r.decision) { errors.push(r.error ?? f); continue }
    if (r.decision.supersededBy) { superseded.push(r.decision.code); continue }
    decisions.push(r.decision)
  }
  return { decisions, errors, superseded }
}

/** 這條規則跟這位員工、這張任務的關係：agent 指定給他、tag 對到任務、global 全員、none 不相干 */
export function decisionMatch(d: Pick<TeamDecision, 'appliesTo'>, agentId: string, task?: TaskForMatch | null): 'agent' | 'tag' | 'global' | 'none' {
  const agents = d.appliesTo.filter((x) => !x.startsWith('tag:') && !x.includes('/'))
  const tags = d.appliesTo.filter((x) => x.startsWith('tag:')).map((x) => x.slice(4).toLowerCase())
  if (!agents.length && !tags.length) return 'global'
  if (agents.includes(agentId)) return 'agent'
  if (task && tags.length) {
    const hay = `${task.type} ${task.ref_type ?? ''} ${task.title}`.toLowerCase()
    if (tags.some((t) => t && (t === task.type.toLowerCase() || hay.includes(t)))) return 'tag'
  }
  return 'none'
}

/** 挑規則：全員最重要的留 2 個位子；其餘給對到這位或這件的（照優先度），還有空再補全員適用、優先度 7 以上的 */
export function selectDecisions(rows: TeamDecision[], agentId: string, task?: TaskForMatch | null, limit = DECISION_PICK): TeamDecision[] {
  const rank = { agent: 3, tag: 2, global: 1, none: 0 } as const
  const withM = rows.filter((d) => !d.supersededBy).map((d) => ({ d, m: decisionMatch(d, agentId, task) })).filter((x) => x.m !== 'none')
  const specific = withM.filter((x) => x.m !== 'global').sort((a, b) => rank[b.m] - rank[a.m] || b.d.priority - a.d.priority || a.d.date.localeCompare(b.d.date))
  const global = withM.filter((x) => x.m === 'global' && x.d.priority >= 7).sort((a, b) => b.d.priority - a.d.priority || a.d.date.localeCompare(b.d.date))
  const reserved = global.filter((g) => g.d.priority >= 9).slice(0, Math.min(DECISION_GLOBAL_RESERVED, limit))
  const out = specific.slice(0, limit - reserved.length).map((x) => x.d)
  out.push(...reserved.map((g) => g.d))
  for (const g of global) {
    if (out.length >= limit) break
    if (!out.includes(g.d)) out.push(g.d)
  }
  return out
}

/** 寫一個決定檔的內容（新增或取代時用；不寫檔，回字串） */
export function formatDecision(d: Omit<TeamDecision, 'file' | 'body'> & { body?: string }): string {
  const list = (xs: string[]) => `[${xs.map((x) => (/^[\w:.-]+$/.test(x) ? x : JSON.stringify(x))).join(', ')}]`
  const lines = [
    '---',
    `date: ${d.date}`,
    `code: ${d.code}`,
    `rule: ${JSON.stringify(d.rule)}`,
    `why: ${JSON.stringify(d.why)}`,
    `scope: ${d.scope}`,
    `applies_to: ${list(d.appliesTo)}`,
    `priority: ${d.priority}`,
    `superseded_by: ${JSON.stringify(d.supersededBy ?? '')}`,
  ]
  if (d.check) {
    lines.push('check:', `  forbid: ${list(d.check.forbid)}`, `  regex: ${list(d.check.regex)}`, `  kinds: ${list(d.check.kinds)}`)
  }
  lines.push('---', '', d.body ?? '')
  return lines.join('\n').trimEnd() + '\n'
}
