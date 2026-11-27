/**
 * 收件匣的 AI 規劃器：沒有規則型處理器的任務，交給模型看「職位說明書＋任務內容＋相關記憶與決定」決定怎麼做。
 *
 * - AI 呼叫是注入的 AiRunner（訂閱、本機模型或 API，任何一家；測試用假的），fast 先、回的計畫不能用就 strong 再試一次。兩次都不行回 null。
 * - 模型只能從「說明書有列＋有工具說明＋已登記」的動作裡挑（ToolSpecs.forRole）；act() 照舊把關，模型挑錯也做不了不該做的事。
 * - 出路只有五種：act 做｜delegate 拆小交給別人｜owner 送決定人（只限授權種類）｜gap 缺工具找技術長｜close 子任務回來後收尾。
 * - 每次呼叫前問額度守門（aiGuard），呼叫後記一筆。
 */
import { classifyDifficulty, harder, isDifficulty } from '../models'
import type { AgentCore } from '../agentCore/core'
import type { AgentRole } from '../agentCore/types'
import { reviseMessage, validateDecisionMeta, type DecisionMeta } from '../owner/text'
import { CORE_RULES } from '../rules'
import type { AiGuard } from './aiGuard'
import type { ToolSpecs } from './toolSpecs'
import type { AiRunner, ContextProvider, InboxTask, Plan } from './types'

/** 規劃上下文（記憶＋決定）最多幾個字 */
export const PLAN_CONTEXT_MAX_CHARS = 2000

export function parsePlan(raw: string, role: Pick<AgentRole, 'id' | 'tools'>, allowedTools: string[], agentIds: string[], ownerTypes: readonly string[]): { plan: Plan | null; error?: string } {
  let j: Record<string, unknown>
  try {
    j = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? '') as Record<string, unknown>
  } catch {
    return { plan: null, error: '不是 JSON' }
  }
  const kind = j.plan
  const allowed = new Set(allowedTools)
  if (kind === 'act') {
    const action = String(j.action ?? '')
    if (!allowed.has(action)) return { plan: null, error: `不能用的動作：${action}` }
    if (['escalate_to_owner', 'request_tool', 'delegate_task'].includes(action)) return { plan: null, error: `${action} 要用 plan owner／gap／delegate 表示` }
    const input = j.input && typeof j.input === 'object' && !Array.isArray(j.input) ? (j.input as Record<string, unknown>) : {}
    return { plan: { plan: 'act', action, input, summary: typeof j.summary === 'string' ? j.summary.slice(0, 200) : undefined } }
  }
  if (kind === 'delegate') {
    const to = String(j.to ?? '')
    if (!agentIds.includes(to) || to === role.id) return { plan: null, error: `不能派給 ${to}` }
    if (!j.title) return { plan: null, error: '派工沒有標題' }
    return { plan: { plan: 'delegate', to, title: String(j.title).slice(0, 120), detail: j.detail ? String(j.detail).slice(0, 1000) : undefined, ...(isDifficulty(j.difficulty) ? { difficulty: j.difficulty } : {}) } }
  }
  if (kind === 'owner') {
    if (!j.proposal || String(j.proposal).length < 8) return { plan: null, error: '提案太短' }
    let followup: { action: string; input: Record<string, unknown> } | undefined
    const f = j.followup as { action?: unknown; input?: unknown } | undefined
    if (f && typeof f === 'object' && f.action) {
      const a = String(f.action)
      if (!(a in role.tools)) return { plan: null, error: `followup 動作 ${a} 不在職位說明書` }
      followup = { action: a, input: f.input && typeof f.input === 'object' ? (f.input as Record<string, unknown>) : {} }
    }
    const dec = validateDecisionMeta(
      {
        type: ownerTypes.includes(String(j.reason)) ? String(j.reason) : 'other',
        title: j.title as string, why: j.why as string, effect: j.effect as string, scope: j.scope as string,
        revertible: j.revertible as boolean, revertNote: j.revert_note as string,
      },
      ownerTypes,
    )
    if (!dec.ok) return { plan: null, error: reviseMessage(dec.missing) }
    return { plan: { plan: 'owner', proposal: String(j.proposal).slice(0, 1500), reason: j.reason ? String(j.reason) : undefined, followup, decision: dec.meta } }
  }
  if (kind === 'gap') {
    const tool = String(j.tool ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 60)
    if (!tool || !j.need) return { plan: null, error: '缺工具要寫 tool 與 need' }
    return { plan: { plan: 'gap', tool, need: String(j.need).slice(0, 1000), kind: j.kind === 'view' ? 'view' : 'code' } }
  }
  if (kind === 'close') {
    if (!j.summary || String(j.summary).length < 4) return { plan: null, error: 'close 要寫做了什麼' }
    return { plan: { plan: 'close', summary: String(j.summary).slice(0, 300) } }
  }
  return { plan: null, error: `不認得的 plan：${String(kind)}` }
}

export function systemPrompt(core: AgentCore, specs: ToolSpecs, role: AgentRole, withChildren = false): string {
  const p = core.project
  const tools = specs.forRole(role, core.registry)
  const l0 = Object.entries(role.tools).filter(([, l]) => l === 'L0').map(([n]) => n)
  const others = core.allRoles().filter((r) => r.id !== role.id).map((r) => `${r.id}（${r.title}）：${r.duties.join('、').slice(0, 60)}`)
  const lines = [...core.redLinesOf(role)].map((n) => p.toolLabels[n] ?? n)
  return `你是「${p.name}」AI 團隊的「${role.title}」（${role.id}），上級是 ${role.reportsTo}。
職責：${role.duties.join('、')}
KPI：${role.kpis.join('、')}

共同規矩：
${CORE_RULES.map((r) => `- ${r}`).join('\n')}

你收到一張派給你的任務，要決定怎麼把它做完。規則：任務一定要做完，不准退回、略過、不做，也不准只回報「需要資料」「做不到」就結束。出路：
1. act：用你自己的一個工具直接做。
2. delegate：你的工具做不到、但別的員工做得到 → 拆小交給他（他做完會帶著結果回到你手上；內容裡的 children 就是之前拆出去的結果）。
3. owner：只限要老闆授權的事（${p.ownerTypes.join('、')}）、紅線或只有老闆能做的（L0），reason 一定要填其中一種。其他一律不准用 owner。
4. gap：誰的工具都做不到 → 缺工具，交給技術長補（補好會回到你手上再做）。工具做不到、用了沒效果、要的報表還沒有，一律選 gap，不要寫「需要人工處理」。

你的工具（名稱｜等級｜說明｜input 形狀）：
${tools.map((t) => `- ${t.name}｜${t.level}｜${t.spec.desc}｜${t.spec.input}`).join('\n') || '（沒有）'}
${l0.length ? `只有老闆能做的（要做就用 owner，followup 放這個動作）：${l0.join('、')}` : ''}
紅線（永遠只有老闆，用 owner、不放 followup）：${lines.join('、')}

其他員工（delegate 用；只派給工具做得到的人；大家都做不到就用 gap）：
${others.join('\n') || '（沒有）'}

只回一個 JSON，不要其他字：
{"plan":"act","action":"工具名","input":{…},"summary":"一句話（做了什麼）"}
{"plan":"delegate","to":"員工 id","title":"一句話","detail":"要做什麼","difficulty":"light|standard|heavy（這件多難：整理回覆類 light、一般 standard、資料庫金流架構類 heavy）"}
{"plan":"owner","proposal":"完整提案","title":"要做什麼（一句白話）","why":"為什麼要做","effect":"同意後會發生什麼","scope":"影響範圍","revertible":true,"revert_note":"怎麼撤回","reason":"授權種類|red_line|L0","followup":{"action":"…","input":{…}}}
{"plan":"gap","tool":"想要的動作名","need":"要它做什麼","kind":"view|code"}
${withChildren ? '{"plan":"close","summary":"只寫子任務實際做了什麼"}（只有子任務都回來、結果已經完成這張任務時才用）\n' : ''}絕對不要宣稱做了工具沒做的事。繁體中文、台灣用語、不用 emoji。input 只填說明裡有的欄位；id 只能用任務內容裡出現過的，不要編。`
}

export function taskText(task: Pick<InboxTask, 'type' | 'title' | 'created_by' | 'ref_type' | 'ref_id' | 'payload'>): string {
  const payload = task.payload ? JSON.stringify(task.payload).slice(0, 3000) : '（沒有）'
  return `任務類型：${task.type}\n派的人：${task.created_by ?? '?'}\n標題：${task.title}\n關聯：${task.ref_type ? `${task.ref_type} ${task.ref_id}` : '（沒有）'}\n內容：${payload}`
}

export type PlanOutcome = { plan: Plan | null; model?: string; error?: string; skippedAi?: string }

export async function planTask(
  deps: { core: AgentCore; specs: ToolSpecs; runner?: AiRunner; guard?: AiGuard; context?: ContextProvider },
  role: AgentRole,
  task: InboxTask,
  extra?: string,
): Promise<PlanOutcome> {
  if (!deps.runner) return { plan: null, error: '這個專案沒有接 AI 規劃器（AiRunner）' }
  const agentIds = deps.core.allRoles().map((r) => r.id)
  const allowed = deps.specs.forRole(role, deps.core.registry).map((t) => t.name)
  let memo = ''
  try {
    memo = (await deps.context?.contextFor(role, task)) ?? ''
  } catch {
    memo = ''
  }
  memo = memo.slice(0, PLAN_CONTEXT_MAX_CHARS)
  const system = systemPrompt(deps.core, deps.specs, role, !!(task.payload as { children?: unknown[] } | null)?.children?.length)
  let lastErr = ''
  // 這件事多難：派工時標的 → 任務類型 → 關鍵字 → 失敗過就升級；第二次（第一次的回答不能用）再升一級
  const start = classifyDifficulty({ type: task.type, title: task.title, payload: task.payload, fails: Math.max(0, ((task as { attempts?: number }).attempts ?? 1) - 1) }, deps.core.project.difficulty).level
  for (const [i, tier] of (['fast', 'strong'] as const).entries()) {
    const difficulty = i === 0 ? start : harder(start)
    if (deps.guard) {
      const g = await deps.guard.allowed()
      if (!g.ok) return { plan: null, skippedAi: g.reason }
    }
    // 記帳帶任務類型（task_type）：難度調整建議是改 difficulty.byType，只有這裡照任務類型分難度
    const rec = { agentId: role.id, purpose: `team:inbox:${role.id}`, taskType: task.type }
    let resp: Awaited<ReturnType<AiRunner>>
    try {
      const user = taskText(task) + (memo ? `\n\n${memo}` : '') + (extra ? `\n\n補充：${extra}` : '') + (lastErr ? `\n\n上一次的回答不能用：${lastErr}。請改。` : '')
      resp = await deps.runner({ agentId: role.id, purpose: rec.purpose, system, user, tier, difficulty, maxTokens: 700 })
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e)
      await deps.guard?.record({ ...rec, difficulty, error: lastErr })
      continue
    }
    // 成功率：拿到能用的計畫才算 ok（回了但解析不了、不合規＝失敗）
    const r = parsePlan(resp.text, role, allowed, agentIds, deps.core.project.ownerTypes)
    await deps.guard?.record({
      ...rec, model: resp.model ?? tier, via: resp.via, costUsd: resp.costUsd, difficulty: resp.difficulty ?? difficulty,
      inputTokens: resp.inputTokens, outputTokens: resp.outputTokens, ok: !!r.plan,
    })
    if (r.plan) return { plan: r.plan, model: resp.model ?? tier }
    lastErr = r.error ?? '解析失敗'
  }
  return { plan: null, error: lastErr }
}

export type { DecisionMeta }
