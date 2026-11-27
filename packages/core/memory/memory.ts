/**
 * 員工記憶（aiteam.agent_memory）＋決定紀錄（decisions/ 檔案）接進收件匣。
 *
 *   const memory = createTeamMemory({ store, runner, guard, decisions: () => loadDecisions('decisions').decisions })
 *   createInbox({ ..., context: memory })        // 規劃時帶相關記憶與決定（有字數上限）、做完值得記的補一則
 *
 * 寫：收件匣做完「值得記」的任務（notableReasons）→ 0～2 則：有 AI（注入的 runner、額度夠、記憶一天的次數沒滿）就請它寫成一兩句，
 *     不然用規則型的句子。決定人駁回、同意時改了參數 → 記一則老闆偏好（core 的 onOwnerDecision 掛鉤）。
 *     存之前一律去個資（prepareMemoryText），換完還像個資就不存；跟現有的很像（textSimilarity ≥ 0.8）就加權重不另存。
 * 讀：contextFor 給規劃器：老闆的決定（selectDecisions）＋這位員工最相關的記憶（selectMemories），用到的 uses+1。
 * 絕不丟例外：記憶寫不進去不能讓任務跟著失敗。
 */
import type { AgentRole } from '../agentCore/types'
import type { AiGuard } from '../inbox/aiGuard'
import type { AiRunner, ContextProvider, InboxTask, StepOutcome } from '../inbox/types'
import type { Store } from '../store/types'
import { dayStartIso } from '../time'
import { tr, type Locale } from '../i18n'
import { selectDecisions, type TeamDecision } from './decisions'
import { M } from './messages'
import {
  MEMORY_ACTIVE_CAP, overCap, scrubPii,
  memoryKindLabel, notableReasons, parseLearned, prepareMemoryText, ruleLessons, selectMemories, textSimilarity,
  type MemoryKind, type NotableInput, type ScrubOptions,
} from './pure'

/** 記憶相關的 AI 呼叫一天最多幾次（專案時區） */
export const MEMORY_AI_DAILY_CAP = 120
/** contextFor 最多幾個字（規劃器另外還會再截 PLAN_CONTEXT_MAX_CHARS） */
export const MEMORY_CONTEXT_MAX_CHARS = 1500

export interface TeamMemoryOptions {
  store: Store
  timezone?: string
  runner?: AiRunner
  guard?: AiGuard
  decisions?: () => TeamDecision[] | Promise<TeamDecision[]>
  scrub?: ScrubOptions
  aiDailyCap?: number
  maxContextChars?: number
  /** 專案代號（教訓檔的 project 欄） */
  projectKey?: string
  /** 記憶、規劃上下文、給 AI 的提示用哪種語言（傳 project.locale；預設 zh-TW） */
  locale?: Locale
  now?: () => Date
}

export type RememberInput = { kind: MemoryKind; text: string; tags?: string[]; source?: string; weight?: number; scope?: 'generic' | 'project' }

export function createTeamMemory(o: TeamMemoryOptions) {
  const store = o.store
  const tz = o.timezone ?? 'Asia/Taipei'
  const now = o.now ?? (() => new Date())
  const cap = o.aiDailyCap ?? MEMORY_AI_DAILY_CAP
  const core_key = o.projectKey ?? 'project'
  const locale: Locale = o.locale ?? 'zh-TW'
  const msg = tr(M, locale)
  const scrub: ScrubOptions = { ...(o.scrub ?? {}), locale: o.scrub?.locale ?? locale }

  async function aiAllowed(): Promise<boolean> {
    if (!o.runner) return false
    try {
      if (o.guard && !(await o.guard.allowed()).ok) return false
      const c = await store.countAiCalls({ since: dayStartIso(tz, now().getTime()), purposePrefix: 'team:memory' })
      return c.calls < cap
    } catch {
      return false
    }
  }

  async function rememberLesson(agentId: string, m: RememberInput): Promise<{ id: number | null; status: 'added' | 'merged' | 'rejected'; reason?: string }> {
    try {
      const p = prepareMemoryText(m.text, scrub)
      if (!p.ok) return { id: null, status: 'rejected', reason: p.reason }
      const tags = [...new Set((m.tags ?? []).map((t) => String(t).toLowerCase().trim().slice(0, 40)).filter(Boolean))].slice(0, 8)
      const existing = await store.listMemories(agentId)
      const dup = existing.find((e) => textSimilarity(e.text, p.text) >= 0.8)
      if (dup) {
        await store.updateMemory(dup.id, { weight: Math.min(5, Number(dup.weight) + 0.5), tags: [...new Set([...(dup.tags ?? []), ...tags])].slice(0, 12) })
        return { id: dup.id, status: 'merged' }
      }
      const id = await store.insertMemory({ agent_id: agentId, kind: m.kind, text: p.text, tags, source: m.source ?? null, weight: m.weight ?? 1, scope: m.scope ?? 'project' })
      return { id, status: 'added' }
    } catch {
      return { id: null, status: 'rejected', reason: 'error' }
    }
  }

  const REASON_KEY = {
    needed_tool: 'rNeededTool', handed: 'rHanded', not_owner_matter: 'rNotOwner',
    failed_then_ok: 'rFailedThenOk', tool_built: 'rToolBuilt', rerouted: 'rRerouted', check_blocked: 'rCheckBlocked',
  } as const satisfies Record<string, keyof typeof M>
  const reasonText = (r: string) => (r in REASON_KEY ? msg(REASON_KEY[r as keyof typeof REASON_KEY]) : r)

  async function aiLessons(task: InboxTask, out: StepOutcome, reasons: string[]): Promise<{ kind: MemoryKind; text: string; tags: string[] }[]> {
    const facts = msg('learnFacts', {
      type: task.type, title: task.title.slice(0, 120), what: reasons.map(reasonText).join(msg('reasonSep')),
      result: String('summary' in out ? out.summary : 'error' in out ? out.error : '').slice(0, 300), last: task.last_error ? task.last_error.slice(0, 200) : '',
    })
    const purpose = `team:memory:learn:${task.assignee}`
    const resp = await o.runner!({
      agentId: task.assignee, purpose, tier: 'fast', difficulty: 'light', maxTokens: 300,
      system: msg('learnSystem', { agent: task.assignee }),
      user: facts,
    }).catch(async (e: unknown) => {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 300) || msg('aiFailed')
      if (o.guard) await o.guard.record({ agentId: task.assignee, purpose, difficulty: 'light', error })
      else await store.insertAiCall({ agent_id: task.assignee, purpose, via: 'subscription', model: null, cost_usd: 0, difficulty: 'light', ok: false, error }).catch(() => {})
      throw e
    })
    const used = { difficulty: resp.difficulty ?? 'light', ok: true } as const
    await o.guard?.record({ agentId: task.assignee, purpose, model: resp.model, via: resp.via, costUsd: resp.costUsd, inputTokens: resp.inputTokens, outputTokens: resp.outputTokens, ...used })
    if (!o.guard) await store.insertAiCall({ agent_id: task.assignee, purpose, via: resp.via ?? 'subscription', model: resp.model ?? null, cost_usd: 0, input_tokens: resp.inputTokens ?? null, output_tokens: resp.outputTokens ?? null, ...used }).catch(() => {})
    return parseLearned(resp.text)
  }

  /** 收件匣做完一張任務：值得記就寫 0～2 則。回寫了幾則 */
  async function learnFromTask(task: InboxTask, out: StepOutcome): Promise<number> {
    try {
      const input: NotableInput = {
        outcome: out.kind,
        summary: 'summary' in out ? out.summary : 'error' in out ? out.error : undefined,
        attempts: task.attempts,
        lastError: task.last_error,
        result: 'result' in out && out.result && typeof out.result === 'object' ? (out.result as Record<string, unknown>) : null,
        escalations: task.escalations as NotableInput['escalations'],
      }
      const reasons = notableReasons(input)
      if (!reasons.length) return 0
      let items: { kind: MemoryKind; text: string; tags: string[] }[] = []
      if (await aiAllowed()) items = await aiLessons(task, out, reasons).catch(() => [])
      if (!items.length) items = ruleLessons(task, reasons, input, locale).map((x) => ({ ...x, tags: [] }))
      let n = 0
      for (const it of items.slice(0, 2)) {
        const r = await rememberLesson(task.assignee, { kind: it.kind, text: it.text, tags: [task.type, ...reasons, ...it.tags], source: `task:${task.id}` })
        if (r.status === 'added') n++
      }
      return n
    } catch {
      return 0
    }
  }

  /** 決定人駁回、或同意時改了參數：記一則老闆偏好（不叫 AI） */
  async function learnFromOwnerDecision(p: { agentId: string; approvalId: string; summary: string; action: string; kind: 'rejected' | 'modified'; note?: string | null; changedKeys?: string[] }) {
    const what = String(p.summary ?? '').replace(/\s+/g, ' ').slice(0, 60)
    const text = p.kind === 'rejected'
      ? msg('ownerRejected', { what, note: p.note ? String(p.note).slice(0, 80) : null })
      : msg('ownerModified', { what, keys: p.changedKeys?.length ? p.changedKeys.slice(0, 4).join(msg('keySep')) : null })
    return rememberLesson(p.agentId, { kind: 'preference', text, tags: [p.action, p.kind === 'rejected' ? 'owner_rejected' : 'owner_modified'], source: `approval:${p.approvalId}`, weight: 1.5 })
  }

  /** 規劃器用：挑相關的記憶寫成條列，順手記「用過」 */
  async function memoryLines(agentId: string, task: { type: string; title: string; ref_type?: string | null }): Promise<string[]> {
    try {
      const rows = await store.listMemories(agentId)
      if (!rows.length) return []
      const picked = selectMemories(rows, task, { now: now().getTime() })
      const at = now().toISOString()
      await Promise.all(picked.map((m) => store.updateMemory(m.id, { uses: (m.uses ?? 0) + 1, last_used_at: at })))
      return picked.map((m) => msg('memLine', { label: memoryKindLabel(m.kind, locale), text: m.text }))
    } catch {
      return []
    }
  }

  async function decisionLines(agentId: string, task: { type: string; title: string; ref_type?: string | null }): Promise<string[]> {
    try {
      return selectDecisions((await o.decisions?.()) ?? [], agentId, task).map((d) => `- ${d.rule}`)
    } catch {
      return []
    }
  }

  /** ContextProvider：老闆的決定在前、自己的記憶在後，整段有字數上限（先截記憶） */
  async function contextFor(role: AgentRole, task: InboxTask): Promise<string> {
    const max = o.maxContextChars ?? MEMORY_CONTEXT_MAX_CHARS
    const dec = await decisionLines(role.id, task)
    const mem = await memoryLines(role.id, task)
    const parts: string[] = []
    if (dec.length) parts.push(msg('ctxDecisions', { lines: dec.join('\n') }))
    if (mem.length) parts.push(msg('ctxMemories', { lines: mem.join('\n') }))
    let s = parts.join('\n\n')
    if (s.length > max) s = s.slice(0, max - 1) + '…'
    return s
  }

  /**
   * 每週整理記憶（記在內部稽核名下）：很像的合併（留權重高的、加權重）、超過上限的封存分數低的；
   * scope generic 的整理成教訓檔內容（呼叫端寫進 docs/lessons/，之後搬進模組）。回整理結果。
   */
  async function tidy(agentId: string, o2: { cap?: number; projectKey?: string } = {}) {
    const rows = await store.listMemories(agentId)
    const at = now().toISOString()
    let merged = 0
    const alive = [...rows].sort((a, b) => Number(b.weight) - Number(a.weight) || a.id - b.id)
    const gone = new Set<number>()
    for (let i = 0; i < alive.length; i++) {
      if (gone.has(alive[i].id)) continue
      for (let j = i + 1; j < alive.length; j++) {
        if (gone.has(alive[j].id)) continue
        if (textSimilarity(alive[i].text, alive[j].text) >= 0.8) {
          gone.add(alive[j].id)
          await store.updateMemory(alive[j].id, { archived_at: at })
          await store.updateMemory(alive[i].id, { weight: Math.min(5, Number(alive[i].weight) + 0.5), tags: [...new Set([...(alive[i].tags ?? []), ...(alive[j].tags ?? [])])].slice(0, 12) })
          merged++
        }
      }
    }
    const left = rows.filter((r) => !gone.has(r.id))
    const extra = overCap(left, o2.cap ?? MEMORY_ACTIVE_CAP, now().getTime())
    for (const id of extra) await store.updateMemory(id, { archived_at: at })
    const day = at.slice(0, 10)
    const lessons = left.filter((m) => m.scope === 'generic' && !extra.includes(m.id)).map((m) => {
      const code = `${agentId}-${m.id}`.replace(/_/g, '-')
      const rule = scrubPii(m.text, { locale }).text.replace(/"/g, '\'')
      return {
        file: `${day}-${code}.md`,
        content: `---\ndate: ${day}\nproject: ${o2.projectKey ?? core_key}\nsource: memory\nrule: "${rule}"\nwhy: "${msg('tidyWhy', { agent: agentId })}"\nscope: generic\ntouches: []\nstatus: new\nkit_pr: ""\n---\n`,
      }
    })
    return { agent: agentId, before: rows.length, merged, archived: extra.length, lessons }
  }

  const provider: ContextProvider & {
    rememberLesson: typeof rememberLesson
    learnFromOwnerDecision: typeof learnFromOwnerDecision
    memoryLines: typeof memoryLines
    decisionLines: typeof decisionLines
    tidy: typeof tidy
  } = { contextFor, learnFromTask, rememberLesson, learnFromOwnerDecision, memoryLines, decisionLines, tidy }
  return provider
}

export type TeamMemory = ReturnType<typeof createTeamMemory>
