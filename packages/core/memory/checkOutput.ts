/**
 * checkOutput 掛鉤：員工的產出（公告、貼文、信、PRD 段落…）送出前先檢查，錯了帶著問題重寫一次、還錯就不發。
 *
 *   const checker = createOutputChecker({ decisions: () => loadDecisions('decisions').decisions })
 *   checker.register('facts', async (o) => (o.text.includes('排行榜') && !(await featureLive('rank')) ? ['寫了還沒上線的排行榜'] : []))
 *   createInbox({ ..., checker })               // 收件匣：output 類工具送出前自動檢查
 *   await withOutputCheck(checker, produce, meta) // 規則型處理器自己產文字時用
 *
 * 兩種來源：
 *   ① 決定紀錄的 check 欄位（forbid 禁用詞、regex、kinds 只管哪幾種產出）——老闆糾正一次，寫進決定紀錄就變成自動檢查。
 *   ② 專案註冊的檢查器（事實檢查：對照現況，例如功能有沒有上線）。框架只管註冊與呼叫，檢查內容由專案寫。
 * 檢查器丟錯算「沒通過」（寧可不發）。
 */
import type { OutputChecker, OutputCheckResult } from '../inbox/types'
import { decisionMatch, type TeamDecision } from './decisions'

export interface OutputMeta {
  text: string
  /** 產出種類：notice、post、email、prd… */
  kind?: string
  agentId: string
  taskId?: string
  action?: string
}

export type CheckFn = (o: OutputMeta) => Promise<string[]> | string[]

/** 決定紀錄的 check 欄位 → 問題清單（純函式） */
export function decisionProblems(decisions: TeamDecision[], o: OutputMeta): string[] {
  const out: string[] = []
  const kind = (o.kind ?? '').toLowerCase()
  for (const d of decisions) {
    if (!d.check || d.supersededBy) continue
    if (d.check.kinds.length && !d.check.kinds.includes(kind)) continue
    // 指定了員工的規則只檢查那幾位；只寫 tag 或全員的一律檢查
    const agents = d.appliesTo.filter((x) => !x.startsWith('tag:') && !x.includes('/'))
    if (agents.length && decisionMatch(d, o.agentId) !== 'agent') continue
    for (const w of d.check.forbid) if (w && o.text.includes(w)) out.push(`用了禁用詞「${w}」（決定 ${d.code}：${d.rule}）`)
    for (const r of d.check.regex) {
      let re: RegExp
      try { re = new RegExp(r) } catch { continue }
      const m = o.text.match(re)
      if (m) out.push(`出現「${m[0]}」（決定 ${d.code}：${d.rule}）`)
    }
  }
  return [...new Set(out)]
}

export function createOutputChecker(o: { decisions?: () => TeamDecision[] | Promise<TeamDecision[]> } = {}) {
  const checks = new Map<string, CheckFn>()
  const checker: OutputChecker & { register(name: string, fn: CheckFn): void; unregister(name: string): void; names(): string[] } = {
    register(name, fn) {
      if (!name.trim()) throw new Error('檢查器要有名字')
      checks.set(name, fn)
    },
    unregister(name) {
      checks.delete(name)
    },
    names: () => ['decisions', ...checks.keys()],
    async check(meta: OutputMeta): Promise<OutputCheckResult> {
      const problems: string[] = []
      try {
        problems.push(...decisionProblems((await o.decisions?.()) ?? [], meta))
      } catch (e) {
        problems.push(`讀決定紀錄失敗：${(e as Error).message}`)
      }
      for (const [name, fn] of checks) {
        try {
          problems.push(...((await fn(meta)) ?? []))
        } catch (e) {
          problems.push(`檢查器「${name}」出錯：${(e as Error).message}`)
        }
      }
      return { ok: problems.length === 0, problems }
    },
  }
  return checker
}

export type OutputCheckerInstance = ReturnType<typeof createOutputChecker>

/**
 * 產一份文字 → 檢查 → 不過就把問題交回去重寫一次 → 還不過就不發（ok false，呼叫端不送出）。
 * produce(feedback) 第一次 feedback 是 undefined，第二次是問題清單。
 */
export async function withOutputCheck(
  checker: OutputChecker | undefined,
  produce: (feedback?: string[]) => Promise<string>,
  meta: Omit<OutputMeta, 'text'>,
): Promise<{ ok: true; text: string; rewrote: boolean } | { ok: false; text: string; problems: string[] }> {
  const first = await produce()
  if (!checker) return { ok: true, text: first, rewrote: false }
  const c1 = await checker.check({ ...meta, text: first })
  if (c1.ok) return { ok: true, text: first, rewrote: false }
  const second = await produce(c1.problems)
  const c2 = await checker.check({ ...meta, text: second })
  if (c2.ok) return { ok: true, text: second, rewrote: true }
  return { ok: false, text: second, problems: c2.problems }
}
