/**
 * 老闆會議的純邏輯（一場會議討論所有待確認）。
 *
 * 會議對話框裡**沒有任何按鈕**，決定、跳過、再討論、要結論、散會全用講的（parseDecisionIntent；拿不準的才問 AI，intentFromJson）。
 * 主持人一件一件帶：介紹＋建議 → 人問、討論 → 停下來出結論（建議同意／不同意＋理由＋風險）並問一句 ASK_DECISION →
 * 決定人用講的回。「繼續討論」之後要有真人新的發言才再出結論，而且不准出一張跟上一張很像的（isRepeatConclusion）。
 * 按鈕只在會議外的待確認清單。
 */

export type ItemStatus = 'todo' | 'discussing' | 'continue' | 'approved' | 'rejected' | 'revise' | 'skipped' | 'outside'
export interface AgendaItem {
  decision_id: string
  title: string
  why: string
  effect: string
  scope: string
  type: string
  staff: string[]
  status: ItemStatus
  result?: string | null
  /** 投票與決定紀錄 */
  record?: {
    votes?: Record<string, { action: 'approve' | 'reject' | 'revise'; at: string; note?: string }>
    decided_by?: string[]
    present?: string[]
    /** AI 判讀出來的決定：等這位決定人明講確認才算 */
    confirm?: { by: string; action: 'approve' | 'reject' | 'revise'; note: string; at: string } | null
    /** 搶到執行權的那一刻（同一件只執行一次） */
    executing?: { at: string; action: string } | null
  } | null
}
export interface DecisionLike { id: string; title: string; why: string; effect: string; scope: string; type: string; agent?: { id: string } }

export const DONE: ItemStatus[] = ['approved', 'rejected', 'revise', 'skipped', 'outside']
export const isDone = (s: ItemStatus) => DONE.includes(s)
export const ITEM_STATUS_ZH: Record<ItemStatus, string> = { todo: '未討論', discussing: '討論中', continue: '繼續討論', approved: '同意', rejected: '駁回', revise: '改完再議', skipped: '跳過', outside: '已在會外處理' }

export const toItem = (d: DecisionLike): AgendaItem => ({ decision_id: d.id, title: d.title, why: d.why, effect: d.effect, scope: d.scope, type: d.type, staff: d.agent ? [d.agent.id] : [], status: 'todo', result: null, record: null })
export const buildAgenda = (pending: DecisionLike[]): AgendaItem[] => pending.map(toItem)

/** 會議中新進來的待確認接在最後；已經不在清單裡（會外處理、過期）的標 outside */
export function mergeAgenda(agenda: AgendaItem[], pending: DecisionLike[]): { agenda: AgendaItem[]; added: AgendaItem[] } {
  const ids = new Set(pending.map((p) => p.id))
  const have = new Set(agenda.map((a) => a.decision_id))
  const next = agenda.map((a) => (!isDone(a.status) && !ids.has(a.decision_id) ? { ...a, status: 'outside' as const, result: a.result ?? '已在會外處理或過期' } : a))
  const added = pending.filter((p) => !have.has(p.id)).map(toItem)
  return { agenda: [...next, ...added], added }
}

export function currentIndex(agenda: AgendaItem[], pos: number): number {
  for (let i = Math.max(0, pos); i < agenda.length; i++) if (!isDone(agenda[i].status)) return i
  for (let i = 0; i < agenda.length; i++) if (!isDone(agenda[i].status)) return i
  return -1
}

export type IntentKind = 'approve' | 'reject' | 'revise' | 'skip' | 'end' | 'continue' | 'conclude'
export type DecisionIntent = { kind: IntentKind; reason: string } | { kind: 'none' } | { kind: 'unsure' }

/** 否定＋決定字（「不要駁回」「別同意」）：意思可能相反，交給 AI 判斷 */
const NEG_DECIDE = /(不要|別|不用|不必|先不要|不能|不准|沒有要|還不要|不是要)(駁回|拒絕|否決|同意|核准|通過|批准|照做|照建議|照這個做)/
const REJECT_STRONG = /駁回|否決|退件|先不做|不要做|不做了|不批|等.{1,30}(再說|再提|再議|再做|再來|再送|再談|再開)/
const APPROVE_STRONG = /照(剛剛|剛才|主持人|你|你們)?的?建議(做|走|辦)?|就照這樣(做|辦)?|照這個做|照做|就做吧|(ok|OK|Ok)\s*就做|批准|核准|這件同意|同意這件|放行|准了/
const REJECT_WEAK = /不同意|拒絕|不通過|先不要|擱置|不行|不要|不用|放棄/
const APPROVE_WEAK = /同意|可以做|可以上|做吧|上吧|通過/
const HEDGE = /但|可是|不過|如果|除非|只是/

/** 決定人說的一句話是不是在做決定（純函式）。unsure＝規則拿不準 */
export function parseDecisionIntent(text: string): DecisionIntent {
  const t = text.trim()
  if (!t) return { kind: 'none' }
  const reason = t.replace(/\s+/g, ' ').slice(0, 200)
  const bare = t.replace(/[\s。．.！!～~，,、：:；;「」『』]/g, '')
  const rev = /(改完再議|退回修改|改好再(提|議|送))[：:，,\s]*(.*)$/.exec(t)
  if (rev) return { kind: 'revise', reason: (rev[3] ?? '').trim().length >= 2 ? rev[3].trim().slice(0, 300) : reason }
  if (/給(我|個|出)?結論|結論呢|做個結論|那就這樣吧?$|^就這樣吧?$|你們的建議呢|建議是什麼/.test(bare)) return { kind: 'conclude', reason: '' }
  if (/散會|結束會議|會議結束|今天(先)?(到這|這樣)/.test(bare)) return { kind: 'end', reason: '' }
  const short = bare.length <= 12
  if (/跳過|略過/.test(bare) || (short && /下一件|下一個|晚點再說|之後再說|改天再(談|說)/.test(bare))) return { kind: 'skip', reason: '' }
  if (/(再|繼續)(討論|聊|談|想想)|還要(討論|想)|先別決定|不急著決定/.test(bare) && !/等.{1,30}再/.test(bare)) return { kind: 'continue', reason: '' }
  const question = /[？?]|嗎|呢$/.test(t)
  if (NEG_DECIDE.test(bare)) return { kind: 'unsure' }
  const noNeg = bare.replace(/不同意/g, '＿')
  const rejS = REJECT_STRONG.test(bare), appS = APPROVE_STRONG.test(noNeg)
  const rejW = short && REJECT_WEAK.test(bare), appW = short && APPROVE_WEAK.test(noNeg)
  const rej = rejS || rejW, app = appS || appW
  if (!rej && !app) {
    if (!question && (REJECT_WEAK.test(bare) || APPROVE_WEAK.test(noNeg))) return { kind: 'unsure' }
    return { kind: 'none' }
  }
  if (question) return rejS || appS ? { kind: 'unsure' } : { kind: 'none' }
  if (rej && app) return rejS && !appS ? { kind: 'reject', reason } : appS && !rejS ? { kind: 'approve', reason } : { kind: 'unsure' }
  if (HEDGE.test(bare) && !(rejS || appS)) return { kind: 'unsure' }
  return rej ? { kind: 'reject', reason } : { kind: 'approve', reason }
}

/** AI 判讀的決定要等確認這麼久（過了就當沒問過） */
export const CONFIRM_TTL_MS = 10 * 60_000
/** 主持人問「我理解你是要同意，確定嗎？」之後的明講確認 */
export function isConfirmYes(text: string): boolean {
  const bare = String(text ?? '').replace(/[\s。．.！!～~，,、：:；;「」『』]/g, '')
  return /^(確定|確認|對|對的|是|是的|沒錯|沒問題|好|好的|yes|ok)(同意|要同意|執行)?(吧|啊|喔|呀)?$/i.test(bare)
}

/** AI 回的 {"decide":…,"reason":…}；壞掉或不認得一律 none（當一般發言） */
export function intentFromJson(raw: string, text: string): DecisionIntent {
  try {
    const j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') as { decide?: string; reason?: string }
    const k = j.decide as IntentKind
    if (!['approve', 'reject', 'revise', 'skip', 'end', 'continue', 'conclude'].includes(k)) return { kind: 'none' }
    return { kind: k, reason: (String(j.reason ?? '').trim() || text.trim()).slice(0, 200) }
  } catch {
    return { kind: 'none' }
  }
}

export function textSimilarity(a: string, b: string): number {
  const grams = (s: string) => { const x = s.replace(/[\s。，、,.！!？?：:（）()「」]/g, ''); const out: string[] = []; for (let i = 0; i < x.length - 1; i++) out.push(x.slice(i, i + 2)); return out }
  const A = grams(a), B = grams(b)
  if (!A.length || !B.length) return a.trim() === b.trim() ? 1 : 0
  const pool = new Map<string, number>()
  for (const g of B) pool.set(g, (pool.get(g) ?? 0) + 1)
  let hit = 0
  for (const g of A) { const n = pool.get(g) ?? 0; if (n > 0) { hit++; pool.set(g, n - 1) } }
  return (2 * hit) / (A.length + B.length)
}

export interface Conclusion { recommend: 'approve' | 'reject' | null; reason: string; risk: string }
export const REPEAT_SIMILARITY = 0.6
export function isRepeatConclusion(prev: Partial<Conclusion> | null | undefined, next: Conclusion): boolean {
  if (!prev) return false
  return (prev.recommend ?? null) === next.recommend && textSimilarity(String(prev.reason ?? ''), next.reason) >= REPEAT_SIMILARITY
}

/** 結論之後主持人一定問這句（沒有按鈕，老闆用講的回） */
export const ASK_DECISION = '要同意、駁回，還是再討論？'
/** 最後一則訊息停這麼久才出結論 */
export const CONCLUDE_IDLE_MS = 15_000
/** 會議室這麼久沒有真人在場就自動散會（沒決定的回待確認） */
export const IDLE_CLOSE_MS = 30 * 60_000

export function parseConclusion(raw: string): Conclusion {
  try {
    const j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') as { recommend?: string; reason?: string; risk?: string }
    const rec = j.recommend === 'approve' || j.recommend === 'reject' ? j.recommend : null
    const risk = String(j.risk ?? '').trim()
    return { recommend: rec, reason: String(j.reason ?? '').trim().slice(0, 160) || (rec ? '' : '主持人沒能給建議，請直接決定。'), risk: /^(無|沒有|none)?[。.]?$/i.test(risk) ? '' : risk.slice(0, 160) }
  } catch {
    return { recommend: null, reason: '主持人沒能給建議，請直接決定。', risk: '' }
  }
}

export function conclusionText(c: Conclusion): string {
  const head = c.recommend === 'approve' ? '建議同意' : c.recommend === 'reject' ? '建議不同意' : '請你直接決定'
  return [`${head}${c.reason ? `：${c.reason}` : ''}`, c.risk ? `同意前注意：${c.risk}` : '', ASK_DECISION].filter(Boolean).join('\n')
}

export function introText(item: AgendaItem, i: number, n: number): string {
  return `第 ${i + 1}／${n} 件：${item.title}\n為什麼：${item.why}\n同意後：${item.effect}\n範圍：${item.scope}`
}

export function summaryText(agenda: AgendaItem[]): string {
  const pick = (s: ItemStatus) => agenda.filter((a) => a.status === s)
  const line = (label: string, list: AgendaItem[], withResult = false) => (list.length ? `${label}（${list.length}）：${list.map((a) => `${a.title}${withResult && a.result ? `（${a.result}）` : ''}`).join('；')}` : '')
  const lines = [line('同意並已執行', pick('approved'), true), line('駁回', pick('rejected')), line('改完再議', pick('revise'), true), line('跳過（留在待確認）', pick('skipped')), line('已在會外處理', pick('outside'))].filter(Boolean)
  return `會議結束。\n${lines.join('\n') || '沒有討論任何一件。'}`
}
