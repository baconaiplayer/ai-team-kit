/**
 * 老闆會議：一場會議＝議程是開會那一刻所有待確認（會議中新進來的接在最後），全站同時只有一場 open。
 *
 *   const m = createOwnerMeeting({ core, runner })
 *   await m.open('owner_a')               // 開會（已經有一場就回那場）
 *   await m.say(id, 'owner_a', '這件同意') // 真人說話：一定有人回（主持人或 AI 員工）；決定也是用講的
 *   await m.tick(id)                      // 排程或畫面輪詢叫：停 15 秒出結論、等的決定人離開就照票執行、30 分鐘沒人在自動散會
 *   await m.decideOutside(...)            // 會議外的待確認清單按鈕：這件在開著的會議議程裡就擋
 *
 * 規則：
 *   - 會議對話框沒有任何按鈕，全部用對話確認；主持人出結論後一定問「要同意、駁回，還是再討論？」。
 *   - 自然語言做決定，含否定詞處理（「不要駁回」這種交給 AI 判斷，沒有 AI 就請他講清楚）；只有決定人的話算數。
 *   - 在場的決定人要一致才執行，只有一人在場一人生效；不一致＝分歧，回到討論。
 *     在等另一位決定人、他離開了 → tick 照在場的人的票執行；「繼續討論」＝之前的票作廢。
 *   - 規則判不出來、AI 判成「同意」的：先把理解講出來，決定人明講「確定」（或「這件同意」）才執行。
 *   - 議程用樂觀鎖寫（agenda_version）：兩人同時投票不會蓋掉對方的票；同一件只會執行一次（先搶「執行中」）。
 *   - 「繼續討論」之後要有真人新的發言才再出結論，而且不准出一張跟上一張很像的（改成問還有沒有要補充）。
 *   - 會議室超過 30 分鐘沒有真人在場自動散會；沒決定的留在待確認（待確認本身不動）。
 */
import type { AgentCore } from '../agentCore/core'
import type { AiGuard } from '../inbox/aiGuard'
import type { AiRunner } from '../inbox/types'
import { decide, listPending, type DecideAction } from '../owner'
import { isDecider, voteOutcome, type Vote, type VoteAction, type VoteOutcome } from '../owner/deciders'
import type { MeetingMessageRow, MeetingRow } from '../store/types'
import { tr } from '../i18n'
import {
  CONCLUDE_IDLE_MS, CONFIRM_TTL_MS, IDLE_CLOSE_MS, buildAgenda, isConfirmYes, conclusionText, currentIndex, intentFromJson, introText, isDone, isRepeatConclusion,
  mergeAgenda, parseConclusion, parseDecisionIntent, summaryText, type AgendaItem, type Conclusion, type DecisionIntent,
} from './agenda'
import { RoomsBusyError, presentHere } from './kinds'
import { M } from './messages'

/** 議程樂觀鎖被搶走時最多重來幾次 */
const MAX_CAS_RETRY = 5
/** 「執行中」標記超過這麼久當作上一次當掉了，可以再搶 */
const EXECUTING_STALE_MS = 5 * 60_000

export interface OwnerMeetingOptions {
  core: AgentCore
  /** 主持人（預設營運長） */
  host?: string
  runner?: AiRunner
  guard?: AiGuard
  now?: () => Date
}

export function createOwnerMeeting(o: OwnerMeetingOptions) {
  const core = o.core
  const store = core.store
  const host = o.host ?? 'coo'
  const now = o.now ?? (() => new Date())
  const iso = () => now().toISOString()
  const deciders = core.project.deciders
  const locale = core.project.locale
  const t = tr(M, locale)
  const ASK = t('askDecision')
  const isHuman = (speaker: string) => speaker !== host && !core.getRole(speaker) && speaker !== 'system'

  async function ai(purpose: string, system: string, user: string): Promise<string | null> {
    if (!o.runner) return null
    if (o.guard && !(await o.guard.allowed()).ok) return null
    try {
      const r = await o.runner({ agentId: host, purpose, system, user, tier: 'fast', difficulty: 'light', maxTokens: 600 })
      await o.guard?.record({ agentId: host, purpose, model: r.model, via: r.via, costUsd: r.costUsd, difficulty: r.difficulty ?? 'light', inputTokens: r.inputTokens, outputTokens: r.outputTokens, ok: true })
      return r.text
    } catch (e) {
      // 失敗也記一筆（ok=false、不算額度），用量報告的成功率才準
      await o.guard?.record({ agentId: host, purpose, difficulty: 'light', ok: false, error: e instanceof Error ? e.message : String(e) }).catch(() => undefined)
      return null
    }
  }

  const post = (m: MeetingRow, kind: MeetingMessageRow['kind'], text: string, meta?: Record<string, unknown>, speaker = host) =>
    store.insertMeetingMessage({ meeting_id: m.id, speaker, kind, text, meta: (meta ?? null) as never })

  async function load(id: string): Promise<MeetingRow> {
    const m = await store.getMeeting(id)
    if (!m) throw new Error(t('notFound'))
    return m
  }

  /**
   * 改議程（樂觀鎖）：每次重讀會議、照最新的議程跑 fn、帶讀到的版本寫回；被別人先改了就重來。
   * fn 回 null＝不用改（回 null）。回寫好的那份會議。
   */
  async function mutate(
    id: string,
    fn: (m: MeetingRow, agenda: AgendaItem[]) => { agenda: AgendaItem[]; extra?: Partial<MeetingRow> } | null,
    prepare?: (m: MeetingRow) => Promise<void>,
  ): Promise<MeetingRow | null> {
    for (let i = 0; i < MAX_CAS_RETRY; i++) {
      const m = await load(id)
      if (prepare) await prepare(m)
      const next = fn(m, [...(m.agenda as AgendaItem[])])
      if (!next) return null
      const version = m.agenda_version ?? 0
      if (await store.updateMeeting(id, { agenda: next.agenda, ...(next.extra ?? {}) }, { ifAgendaVersion: version })) {
        return Object.assign(m, next.extra ?? {}, { agenda: next.agenda, agenda_version: version + 1 })
      }
    }
    throw new Error(t('casFail'))
  }

  /** 換下一件：介紹它；全部有結論就發總結散會 */
  async function advance(id: string): Promise<void> {
    const pending = await listPending(core)
    let idx = -1
    const m = await mutate(id, (cur, agenda) => {
      const merged = mergeAgenda(agenda, pending.map((d) => ({ ...d, agent: d.agent })), locale)
      idx = currentIndex(merged.agenda, cur.pos)
      if (idx >= 0) merged.agenda[idx] = { ...merged.agenda[idx], status: 'discussing' }
      return { agenda: merged.agenda, extra: idx >= 0 ? { pos: idx } : {} }
    })
    if (!m) return
    if (idx < 0) {
      await close(m, 'done')
      return
    }
    const agenda = m.agenda as AgendaItem[]
    await post(m, 'intro', introText(agenda[idx], idx, agenda.length, locale), { idx })
  }

  async function close(m: MeetingRow, reason: 'done' | 'end' | 'idle'): Promise<void> {
    const ok = await store.updateMeeting(m.id, { status: 'closed', closed_reason: reason, closed_at: iso(), outcome: summaryText(m.agenda as AgendaItem[], locale).slice(0, 2000) }, { ifStatus: 'open' })
    if (!ok) return
    m.status = 'closed'
    const left = (m.agenda as AgendaItem[]).filter((a) => !isDone(a.status)).length
    const head = reason === 'idle' ? t('closeIdle', { n: left }) : reason === 'end' ? t('closeEnd', { n: left }) : ''
    await post(m, 'summary', `${head}${head ? '\n' : ''}${summaryText(m.agenda as AgendaItem[], locale)}`, { reason })
  }

  async function open(by: string): Promise<{ meeting: MeetingRow; created: boolean }> {
    const pending = await listPending(core)
    const r0 = await store.openMeeting({ opened_by: by, host, kind: 'decisions', topic: t('decisionsTopic'), attendees: [host], agenda: buildAgenda(pending.map((d) => ({ ...d, agent: d.agent }))) })
    if (!r0.meeting) throw new RoomsBusyError(locale)
    const r = { meeting: r0.meeting, created: r0.created }
    if (r.created) {
      await store.updateMeeting(r.meeting.id, { participants: { [by]: iso() }, last_human_at: iso() })
      r.meeting.participants = { [by]: iso() }
      if (!pending.length) {
        await post(r.meeting, 'system', t('nothingPending'))
        await close(r.meeting, 'done')
      } else {
        await post(r.meeting, 'system', t('openDecisions', { n: pending.length }))
        await advance(r.meeting.id)
      }
    }
    return { meeting: (await store.getMeeting(r.meeting.id))!, created: r.created }
  }

  /** 有人在看會議（畫面輪詢叫）：記在場時間 */
  async function seen(id: string, by: string) {
    const m = await load(id)
    if (m.status !== 'open') return
    await store.updateMeeting(id, { participants: { ...(m.participants ?? {}), [by]: iso() }, ...(isHuman(by) ? { last_human_at: iso() } : {}) })
  }

  async function lastConclusion(m: MeetingRow, idx: number): Promise<MeetingMessageRow | null> {
    const msgs = await store.listMeetingMessages(m.id)
    return [...msgs].reverse().find((x) => x.kind === 'conclusion' && (x.meta as { idx?: number } | null)?.idx === idx) ?? null
  }

  /** 出結論：照目前那件與討論內容；跟上一張很像就不出，改問有沒有要補充 */
  async function conclude(m: MeetingRow): Promise<MeetingMessageRow> {
    const agenda = m.agenda as AgendaItem[]
    const idx = currentIndex(agenda, m.pos)
    const item = agenda[idx]
    const sep = locale === 'en' ? ': ' : '：'
    const talk = (await store.listMeetingMessages(m.id)).filter((x) => x.kind === 'say').slice(-12).map((x) => `${x.speaker}${sep}${x.text}`).join('\n')
    const raw = await ai('team:meeting:conclude', t('concludeSystem'), `${introText(item, idx, agenda.length, locale)}\n\n${t('talkHead', { s: talk || t('noTalk') })}`)
    const c: Conclusion = raw ? parseConclusion(raw, locale) : { recommend: null, reason: t('decideDirect'), risk: '' }
    const prev = await lastConclusion(m, idx)
    if (prev && isRepeatConclusion(prev.meta as Partial<Conclusion>, c)) {
      return post(m, 'say', t('repeatConclusion', { s: ASK }), { idx, repeat: true })
    }
    return post(m, 'conclusion', conclusionText(c, locale), { idx, ...c })
  }

  async function classify(text: string): Promise<DecisionIntent> {
    const raw = await ai('team:meeting:intent', t('intentSystem'), text)
    return raw ? intentFromJson(raw, text) : { kind: 'unsure' }
  }

  const presentOf = async (m: MeetingRow) => {
    const others = (await store.listOpenMeetings()).filter((x) => x.id !== m.id).map((x) => Object.entries(x.participants ?? {}).map(([name, seen_at]) => ({ name, seen_at: String(seen_at) })))
    return presentHere(Object.entries(m.participants ?? {}).map(([name, seen_at]) => ({ name, seen_at })), others, now().getTime(), deciders)
  }
  const executingNow = (it: AgendaItem) => !!it.record?.executing && now().getTime() - Date.parse(it.record.executing.at) < EXECUTING_STALE_MS

  /**
   * 記一票（ballot）或重算（tick：在場的人變了），照在場的決定人算結果。
   * 可以執行就先在議程上搶「執行中」（樂觀鎖），搶到的才 decide，同一件只會執行一次。
   */
  async function settle(id: string, decisionId: string, ballot?: { by: string; action: VoteAction; note: string }): Promise<'executed' | 'failed' | 'waiting' | 'split' | 'none'> {
    const st: { out: VoteOutcome | null; votes: Record<string, Vote>; title: string; idx: number } = { out: null, votes: {}, title: '', idx: -1 }
    let present: string[] = []
    const m = await mutate(id, (cur, agenda) => {
      st.out = null
      const idx = agenda.findIndex((a) => a.decision_id === decisionId)
      const it = agenda[idx]
      if (!it || isDone(it.status) || executingNow(it)) return null
      const votes: Record<string, Vote> = { ...(it.record?.votes ?? {}), ...(ballot ? { [ballot.by]: { action: ballot.action, at: iso(), note: ballot.note } } : {}) }
      if (!Object.keys(votes).length) return null
      const out = voteOutcome(votes, present, deciders, locale)
      Object.assign(st, { out, votes, title: it.title, idx })
      const record = { ...(it.record ?? {}), votes, present, confirm: null }
      if (out.kind === 'wait') {
        if (!ballot) return null // 重算：還在等，什麼都不改
        agenda[idx] = { ...it, record }
      } else if (out.kind === 'split') {
        agenda[idx] = { ...it, status: 'continue', record: { ...record, votes: {} } }
      } else {
        agenda[idx] = { ...it, record: { ...record, executing: { at: iso(), action: out.action } } }
      }
      return { agenda }
    }, async (cur) => { present = await presentOf(cur) })
    const out = st.out as VoteOutcome | null
    if (!m || !out) return out?.kind === 'wait' ? 'waiting' : 'none'
    if (out.kind === 'wait') {
      await post(m, 'say', t('waitOther', { s: out.waitingFor.join(locale === 'en' ? ', ' : '、') }), { idx: st.idx })
      return 'waiting'
    }
    if (out.kind === 'split') {
      await post(m, 'say', t('split', { s: ASK }), { idx: st.idx })
      return 'split'
    }
    const action: DecideAction = out.action
    const by = ballot?.by ?? Object.keys(st.votes).find((v) => isDecider(deciders, v)) ?? ''
    let res: { ok: boolean; message: string }
    try {
      res = await decide(core, decisionId, action, action === 'revise' ? (out.note || ballot?.note || t('reviseDefault')) : out.note, by)
    } catch (e) {
      res = { ok: false, message: t('execError', { s: e instanceof Error ? e.message : String(e) }).slice(0, 300) }
    }
    const fin = await mutate(id, (_cur, agenda) => {
      const idx = agenda.findIndex((a) => a.decision_id === decisionId)
      if (idx < 0) return null
      const it = agenda[idx]
      agenda[idx] = { ...it, status: res.ok ? (action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'revise') : 'continue', result: res.message, record: { ...(it.record ?? {}), executing: null, decided_by: Object.keys(st.votes), ...(res.ok ? {} : { votes: {} }) } }
      return { agenda }
    })
    await post(fin ?? m, 'decision', t('decisionPost', { act: action === 'approve' ? t('actApprove') : action === 'reject' ? t('actReject') : t('actRevise'), title: st.title, msg: res.message }), { idx: st.idx, action, ok: res.ok, by })
    if (res.ok) await advance(id)
    return res.ok ? 'executed' : 'failed'
  }

  /** 真人說話：一定有人回 */
  async function say(id: string, by: string, text: string): Promise<MeetingMessageRow[]> {
    const m = await load(id)
    if (m.status !== 'open') throw new Error(t('ended'))
    const txt = String(text ?? '').trim()
    if (!txt) throw new Error(t('empty'))
    const before = (await store.listMeetingMessages(m.id)).at(-1)?.id ?? 0
    const said = await post(m, 'say', txt.slice(0, 2000), undefined, by)
    await store.updateMeeting(m.id, { participants: { ...(m.participants ?? {}), [by]: iso() }, last_human_at: iso() })
    m.participants = { ...(m.participants ?? {}), [by]: iso() }
    const agenda = m.agenda as AgendaItem[]
    const idx = currentIndex(agenda, m.pos)
    if (idx < 0) { await close(m, 'done'); return store.listMeetingMessages(m.id, before) }
    const item = agenda[idx]
    const did = item.decision_id

    const decider = isDecider(deciders, by)
    let intent: DecisionIntent = decider ? parseDecisionIntent(txt) : { kind: 'none' }
    let byAi = false
    const ask = item.record?.confirm
    if (decider && ask && ask.by === by && now().getTime() - Date.parse(ask.at) <= CONFIRM_TTL_MS && isConfirmYes(txt)) {
      intent = { kind: ask.action, reason: ask.note }
    } else if (intent.kind === 'unsure') {
      intent = await classify(txt)
      byAi = true
    }
    if (intent.kind === 'unsure') {
      await post(m, 'say', t('unsure', { s: ASK }), { idx, reply_to: by })
      return store.listMeetingMessages(m.id, before)
    }
    // AI 判讀出來的「同意」不直接執行：先把理解講出來，請他明講確認
    if (byAi && intent.kind === 'approve') {
      const note = intent.reason
      await store.updateMeetingMessage(said.id, { meta: { cmd: 'confirm_ask' } })
      await mutate(id, (_cur, ag) => {
        const i = ag.findIndex((a) => a.decision_id === did)
        if (i < 0 || isDone(ag[i].status)) return null
        ag[i] = { ...ag[i], record: { ...(ag[i].record ?? {}), confirm: { by, action: 'approve', note, at: iso() } } }
        return { agenda: ag }
      })
      await post(m, 'say', t('confirmAsk', { s: item.title }),{ idx, reply_to: by, confirm: 'approve' })
      return store.listMeetingMessages(m.id, before)
    }
    // 指令（決定、再討論、跳過…）不算「新的討論內容」：繼續討論之後要有真人新的發言才再出結論
    if (intent.kind !== 'none') await store.updateMeetingMessage(said.id, { meta: { cmd: intent.kind } })
    switch (intent.kind) {
      case 'approve':
      case 'reject':
      case 'revise':
        await settle(id, did, { by, action: intent.kind, note: intent.reason })
        break
      case 'continue':
        // 回到討論：之前的票作廢（不然之後一個人說一聲就照舊票執行）
        await mutate(id, (_cur, ag) => {
          const i = ag.findIndex((a) => a.decision_id === did)
          if (i < 0 || isDone(ag[i].status)) return null
          ag[i] = { ...ag[i], status: 'continue', record: { ...(ag[i].record ?? {}), votes: {}, confirm: null } }
          return { agenda: ag }
        })
        await post(m, 'say', t('continueOk'), { idx })
        break
      case 'conclude':
        await conclude(await load(id))
        break
      case 'skip': {
        const done = await mutate(id, (_cur, ag) => {
          const i = ag.findIndex((a) => a.decision_id === did)
          if (i < 0 || isDone(ag[i].status)) return null
          ag[i] = { ...ag[i], status: 'skipped', result: t('skippedResult') }
          return { agenda: ag }
        })
        if (done) {
          await post(m, 'decision', t('skippedPost', { s: item.title }),{ idx, action: 'skip' })
          await advance(id)
        }
        break
      }
      case 'end':
        await close(await load(id), 'end')
        break
      default: {
        if (item.status === 'todo') {
          await mutate(id, (_cur, ag) => {
            const i = ag.findIndex((a) => a.decision_id === did)
            if (i < 0 || ag[i].status !== 'todo') return null
            ag[i] = { ...ag[i], status: 'discussing' }
            return { agenda: ag }
          })
        }
        const talk = (await store.listMeetingMessages(m.id)).slice(-10).map((x) => `${x.speaker}${locale === 'en' ? ': ' : '：'}${x.text}`).join('\n')
        const raw = await ai('team:meeting:reply', t('replySystem'), `${introText(item, idx, agenda.length, locale)}\n\n${t('recentTalk', { s: talk })}`)
        await post(m, 'say', (raw ?? t('replyFallback', { s: item.title })).slice(0, 600), { idx, reply_to: by })
      }
    }
    return store.listMeetingMessages(m.id, before)
  }

  /**
   * 排程或畫面輪詢叫：30 分鐘沒人在自動散會；有票在等別的決定人、那位已經離開 → 照在場的人的票執行；
   * 討論停 15 秒、有真人新的發言才出結論。
   */
  async function tick(id: string): Promise<'closed' | 'concluded' | 'decided' | 'idle'> {
    const m = await load(id)
    if (m.status !== 'open') return 'closed'
    const lastHuman = Date.parse(m.last_human_at ?? m.created_at)
    if (now().getTime() - lastHuman > IDLE_CLOSE_MS) {
      await close(m, 'idle')
      return 'closed'
    }
    const agenda = m.agenda as AgendaItem[]
    const idx = currentIndex(agenda, m.pos)
    if (idx < 0) { await close(m, 'done'); return 'closed' }
    if (Object.keys(agenda[idx].record?.votes ?? {}).length) {
      const r = await settle(id, agenda[idx].decision_id)
      if (r === 'executed' || r === 'failed' || r === 'split') return 'decided'
    }
    const msgs = await store.listMeetingMessages(m.id)
    const last = msgs.at(-1)
    if (!last || now().getTime() - Date.parse(last.created_at) < CONCLUDE_IDLE_MS) return 'idle'
    const prev = [...msgs].reverse().find((x) => x.kind === 'conclusion' && (x.meta as { idx?: number } | null)?.idx === idx)
    const humanAfter = msgs.some((x) => x.kind === 'say' && isHuman(x.speaker) && (!prev || x.id > prev.id) && !(x.meta as { cmd?: string } | null)?.cmd)
    const introAt = [...msgs].reverse().find((x) => x.kind === 'intro' && (x.meta as { idx?: number } | null)?.idx === idx)
    if (prev && !humanAfter) return 'idle'
    if (!prev && !humanAfter && !(introAt && last.id === introAt.id)) return 'idle'
    await conclude(m)
    return 'concluded'
  }

  /** 會議外的待確認清單（按鈕只在這裡）：這件在開著的會議議程裡、還沒結論 → 擋，請在會議裡用講的決定 */
  async function decideOutside(approvalId: string, action: DecideAction, note: string, by: string) {
    const m = await store.getOpenMeeting()
    if (m && (m.agenda as AgendaItem[]).some((a) => a.decision_id === approvalId && !isDone(a.status))) {
      return { ok: false, executed: false, message: t('inMeeting') }
    }
    return decide(core, approvalId, action, note, by)
  }

  async function state(id: string) {
    const m = await load(id)
    return { meeting: m, messages: await store.listMeetingMessages(id) }
  }

  return { open, say, tick, seen, conclude: async (id: string) => conclude(await load(id)), decideOutside, state, close: async (id: string, reason: 'end' | 'idle' = 'end') => close(await load(id), reason) }
}

export type OwnerMeeting = ReturnType<typeof createOwnerMeeting>
