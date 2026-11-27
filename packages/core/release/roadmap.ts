/**
 * PRD「開發路線」那節：跟排程同一份來源（agent_settings 開發 PM 的 plan:*），每天由產生器重寫。純函式。
 *   產生器：createSiteRelease(...).writeRoadmap（工作主機的 npx ai-team-kit worker release 每天跑 prd 階段、commit）。
 *   PRD 裡用 <!-- ROADMAP:START --> … <!-- ROADMAP:END --> 包起來，產生器只換這段，其他章節照舊人寫。
 *   每一件帶 data-period／data-title／data-status，資深產品經理每天拿它對帳：PRD 路線 vs 排程 vs 實際完成（reconcileRoadmap）。
 */
import { normTitle, type PlanChange } from './rules'

export const ROADMAP_START = '<!-- ROADMAP:START -->'
export const ROADMAP_END = '<!-- ROADMAP:END -->'

export type ItemStatus = 'planned' | 'doing' | 'done' | 'released' | 'deferred' | 'rolled_back'
export const STATUS_LABEL: Record<ItemStatus, string> = { planned: '計畫中', doing: '開發中', done: '做完等上線', released: '已上線', deferred: '延期', rolled_back: '已退回' }

export interface RoadmapItem { title: string; status: ItemStatus; note?: string }
export interface RoadmapPeriod {
  period: string
  date: string
  theme: string
  level?: 'full' | 'rough'
  /** 這期整體：released 已上線｜rolled_back 已退回｜planned 規劃中 */
  status: 'released' | 'rolled_back' | 'planned'
  items: RoadmapItem[]
  changes?: PlanChange[]
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const PERIOD_LABEL = { released: '已上線', rolled_back: '已退回', planned: '規劃中' } as const

/** 一條線的路線表（HTML 片段，不含標記） */
export function renderRoadmap(p: { heading: string; note: string; periods: RoadmapPeriod[]; generatedAt: string; hour?: string }): string {
  const rows = [...p.periods].sort((a, b) => a.date.localeCompare(b.date)).map((g) => {
    const items = g.items.length
      ? `<ul class="roadmap-items">${g.items.map((it) => `<li data-period="${esc(g.period)}" data-title="${esc(it.title)}" data-status="${it.status}">${esc(it.title)}<span class="tag">${STATUS_LABEL[it.status]}</span>${it.note ? `<span class="h3n">${esc(it.note)}</span>` : ''}</li>`).join('')}</ul>`
      : '（還沒排項目）'
    const ch = (g.changes ?? []).slice(-5).map((c) => `${c.at.slice(0, 10)} ${esc(c.title)}：${c.kind === 'defer' ? `延到 ${esc(c.to)}` : c.kind === 'remove' ? '拿掉' : c.kind === 'rollback' ? '退回' : c.kind === 'makeup' ? '補上線' : '加入'}（${esc(c.reason)}）`)
    return `<tr data-period="${esc(g.period)}" data-date="${esc(g.date)}" data-status="${g.status}"><td>${esc(g.period)}</td><td>${esc(g.date)}${p.hour ? ` ${esc(p.hour)}` : ''}</td><td>${PERIOD_LABEL[g.status]}${g.level === 'rough' ? '（粗規劃）' : ''}</td><td><b>${esc(g.theme)}</b>${items}${ch.length ? `<p class="h3n">排程異動：${ch.join('；')}</p>` : ''}</td></tr>`
  }).join('\n')
  return `<h3>${esc(p.heading)}</h3>\n<p>${esc(p.note)}（自動產生 ${esc(p.generatedAt.slice(0, 16).replace('T', ' '))}，不要手改這一段）</p>\n<div class="tbl"><table><thead><tr><th>期別</th><th>上線日</th><th>狀態</th><th>主題與項目</th></tr></thead><tbody>\n${rows || '<tr><td colspan="4">還沒有規劃</td></tr>'}\n</tbody></table></div>`
}

/** 只換標記中間那段；找不到標記丟錯（不准悄悄改到別的地方） */
export function replaceRoadmap(html: string, inner: string): string {
  const a = html.indexOf(ROADMAP_START)
  const b = html.indexOf(ROADMAP_END)
  if (a < 0 || b < 0 || b < a) throw new Error('PRD 裡找不到 ROADMAP 標記')
  if (html.indexOf(ROADMAP_START, a + 1) >= 0) throw new Error('PRD 裡有兩組 ROADMAP 標記')
  return `${html.slice(0, a + ROADMAP_START.length)}\n${inner}\n${html.slice(b)}`
}

export interface RoadmapEntry { period: string; title: string; status: ItemStatus }
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
/** 從 PRD 的路線段抽出每一件（對帳用） */
export function parseRoadmap(html: string): { entries: RoadmapEntry[]; periods: { period: string; date: string }[] } | null {
  const a = html.indexOf(ROADMAP_START)
  const b = html.indexOf(ROADMAP_END)
  if (a < 0 || b < a) return null
  const seg = html.slice(a, b)
  const entries = [...seg.matchAll(/<li data-period="([^"]*)" data-title="([^"]*)" data-status="([a-z_]+)"/g)].map((m) => ({ period: unesc(m[1]), title: unesc(m[2]), status: m[3] as ItemStatus }))
  const periods = [...seg.matchAll(/<tr data-period="([^"]*)" data-date="([^"]*)"/g)].map((m) => ({ period: unesc(m[1]), date: m[2] }))
  return { entries, periods }
}

export interface RoadmapDiff { kind: 'prd_outdated' | 'prd_missing' | 'prd_extra' | 'status' | 'date' | 'released_not_in_plan'; period: string; title?: string; text: string }

/**
 * 對帳：PRD 路線（產生器上次寫的快照）vs 排程（現在的 plan）vs 實際（任務結案、上線紀錄）。
 * 只看還沒過太久的期別（since 之後）。回差異清單，空＝一致。
 */
export function reconcileRoadmap(p: {
  prd: { entries: RoadmapEntry[]; periods: { period: string; date: string }[]; generatedAt: string } | null
  plans: { period: string; date: string; items: { title: string }[] }[]
  actual: Record<string, ItemStatus>
  released?: { period: string; title: string }[]
  since: string
  now?: number
  maxAgeHours?: number
}): RoadmapDiff[] {
  const out: RoadmapDiff[] = []
  const now = p.now ?? Date.now()
  const plans = p.plans.filter((x) => x.date >= p.since)
  if (!p.prd) return [{ kind: 'prd_outdated', period: '', text: 'PRD 還沒有自動產生的開發路線' }]
  const age = (now - Date.parse(p.prd.generatedAt)) / 3600_000
  if (age > (p.maxAgeHours ?? 48)) out.push({ kind: 'prd_outdated', period: '', text: `PRD 開發路線 ${Math.floor(age / 24)} 天沒更新` })
  const key = (period: string, title: string) => `${period}|${normTitle(title)}`
  const prdMap = new Map(p.prd.entries.map((e) => [key(e.period, e.title), e]))
  const prdDate = new Map(p.prd.periods.map((x) => [x.period, x.date]))
  const planKeys = new Set<string>()
  for (const g of plans) {
    if (prdDate.has(g.period) && prdDate.get(g.period) !== g.date) out.push({ kind: 'date', period: g.period, text: `${g.period} 排程上線日 ${g.date}，PRD 寫 ${prdDate.get(g.period)}` })
    for (const it of g.items) {
      const k = key(g.period, it.title)
      planKeys.add(k)
      const e = prdMap.get(k)
      if (!e) { out.push({ kind: 'prd_missing', period: g.period, title: it.title, text: `排程有「${it.title}」（${g.period}），PRD 沒有` }); continue }
      const act = p.actual[k] ?? 'planned'
      if (e.status !== act) out.push({ kind: 'status', period: g.period, title: it.title, text: `「${it.title}」（${g.period}）PRD 寫${STATUS_LABEL[e.status]}，實際${STATUS_LABEL[act]}` })
    }
  }
  const sincePeriods = new Set(plans.map((g) => g.period))
  for (const e of p.prd.entries) {
    const d = prdDate.get(e.period) ?? ''
    if (d && d < p.since) continue
    if (e.status === 'deferred') continue
    if (!planKeys.has(key(e.period, e.title)) && (sincePeriods.has(e.period) || d >= p.since)) out.push({ kind: 'prd_extra', period: e.period, title: e.title, text: `PRD 有「${e.title}」（${e.period}），排程沒有` })
  }
  for (const r of p.released ?? []) {
    if (!planKeys.has(key(r.period, r.title)) && plans.some((g) => g.period === r.period)) out.push({ kind: 'released_not_in_plan', period: r.period, title: r.title, text: `「${r.title}」跟著 ${r.period} 上線了，排程上沒有這件` })
  }
  return out
}

/** 任務（開發需求，ref_id＝期別|標題）＋上線紀錄 → 每件的實際狀態；鍵＝期別|正規化標題 */
export function actualStatus(p: {
  tasks: { id: string; status: string; ref_id: string | null; payload?: Record<string, unknown> | null }[]
  /** 上線紀錄（include 的任務 id）；另一條線可以只給已上線的版本 */
  releases: { version: string; status: string; include?: { taskId: string }[] }[]
  releasedVersions?: string[]
}): Record<string, ItemStatus> {
  const out: Record<string, ItemStatus> = {}
  const rel = new Map<string, ItemStatus>()
  for (const r of p.releases) for (const it of r.include ?? []) rel.set(it.taskId, r.status === 'rolled_back' ? 'rolled_back' : 'released')
  const versions = new Set(p.releasedVersions ?? [])
  for (const t of p.tasks) {
    if (!t.ref_id || t.status === 'cancelled' || t.status === 'failed') continue
    const [period, ...rest] = t.ref_id.split('|')
    const k = `${period}|${normTitle(rest.join('|'))}`
    let s: ItemStatus = t.status === 'done' ? 'done' : 'doing'
    if (rel.has(t.id)) s = rel.get(t.id)!
    else if (t.status === 'done' && versions.has(period)) s = 'released'
    out[k] = s
  }
  return out
}

/** 排程（plan:*）＋實際狀態 → 路線表的期別 */
export function periodsFrom(p: {
  plans: { period?: string; version?: string; date: string; theme?: string; level?: string; items?: { title: string; deferred_from?: unknown; defer_reason?: unknown }[]; changes?: PlanChange[] }[]
  actual: Record<string, ItemStatus>
  periodStatus: (period: string, date: string) => RoadmapPeriod['status']
  since: string
}): RoadmapPeriod[] {
  return p.plans.filter((x) => x?.date && x.date >= p.since).map((x) => {
    const period = String(x.period ?? x.version ?? '')
    const items: RoadmapItem[] = (x.items ?? []).map((it) => ({
      title: it.title,
      status: p.actual[`${period}|${normTitle(it.title)}`] ?? 'planned',
      note: it.deferred_from ? `從 ${String(it.deferred_from)} 延過來：${String(it.defer_reason ?? '')}` : undefined,
    }))
    for (const c of x.changes ?? []) if (c.kind === 'defer' && c.from === period && !items.some((i) => normTitle(i.title) === normTitle(c.title))) items.push({ title: c.title, status: 'deferred', note: `延到 ${c.to}：${c.reason}` })
    return { period, date: x.date, theme: x.theme ?? '', level: x.level === 'rough' ? 'rough' : 'full', status: p.periodStatus(period, x.date), items, changes: x.changes }
  })
}
