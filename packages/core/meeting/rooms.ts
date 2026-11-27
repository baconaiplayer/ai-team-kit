/**
 * 會議室：待確認會議以外的會議（討論會議、站會、發想會、緊急會議）＋兩間會議室＋排隊。規則與文字在 ./kinds.ts（純函式）。
 *
 *   const rooms = createMeetingRooms({ core, decisions: createOwnerMeeting({ core, runner }), runner })
 *   await rooms.openDiscussion({ by: 'owner_a', staff: ['dev_pm', 'cto'], topic: '要不要做會員分級', lines: [...PM 對話最近幾則], pmCommandId })
 *   await rooms.say(id, 'owner_a', '我覺得先做最簡單的')  // 真人說話一定有人回（叫到誰誰回，沒叫到主持人回）；「散會」「給結論」＝整理散會
 *   await rooms.tick(id)                                 // 30 分鐘沒真人在：討論會議散會、結論草案貼回 PM 對話（不派）
 *   await rooms.confirmDraft(id, 'owner_a')              // 老闆回 PM 對話「照這個做」：草案的待辦派出去
 *   await rooms.openTeam({ kind: 'standup', members: [...] }) // 兩間都在用就排隊；散會時 drainQueue 補開
 *
 * 散會整理：主持人整理結論與待辦 → 過品質檢查（不過帶問題重寫一次，還不過不派）→ 待辦直接派成任務（有負責人、有期限），
 *   只有五種授權才建待確認（escalate_to_owner，後續動作＝delegate_task：同意後由負責人去做）→ 總結貼回發起的 PM 對話（pm_commands，同一個人、標「來自會議」）。
 *   只有決定人（或主持人）說「散會」「給結論」才整理；整理中出錯一樣散會（不佔住會議室）。
 * 會議對話框沒有按鈕；AI 一律走注入的 runner（訂閱或 API 由專案決定），沒有 runner 用固定句、不呼叫任何東西。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import type { AiGuard } from '../inbox/aiGuard'
import type { AiRunner, OutputChecker } from '../inbox/types'
import { isDecider } from '../owner/deciders'
import type { MeetingMessageRow, MeetingRow } from '../store/types'
import { tr, type Locale } from '../i18n'
import { IDLE_CLOSE_MS, parseDecisionIntent, type AgendaItem } from './agenda'
import {
  QUEUE_STALE_MS, dueHoursOf, draftText, isTeamKind, meetingLabel, parseWrapUp, queueOrder, roomsBusyText, sensitiveTextType, wrapPrompt, wrapUpText,
  type TeamKind, type WrapItem, type WrapUp,
} from './kinds'
import type { OwnerMeeting } from './meeting'
import { M } from './messages'

export interface MeetingRoomsOptions {
  core: AgentCore
  /** 待確認會議（kind decisions 的 say／tick 交給它） */
  decisions?: OwnerMeeting
  runner?: AiRunner
  guard?: AiGuard
  checker?: OutputChecker
  now?: () => Date
  /** 討論會議預設主持人（預設資深產品經理 pm，沒有這位用 coo） */
  discussionHost?: string
  /** 團隊會議主持人（預設 standup／emergency＝coo、ideation＝cmo） */
  teamHosts?: Partial<Record<TeamKind, string>>
  /** 發想會選出的點子交給專案（內容工廠之類） */
  onIdeas?: (ideas: WrapUp['ideas'], meeting: MeetingRow) => Promise<void>
  /** 討論會議的總結貼回 PM 對話；false＝不貼。預設寫一則 pm_commands（status done、meta.from_meeting） */
  postBack?: false | ((m: MeetingRow, text: string, draft: boolean) => Promise<void>)
}

export interface OpenDiscussionInput {
  by: string
  staff: string[]
  topic: string
  host?: string | null
  lines?: string[]
  pmCommandId?: number | null
  /** 「繼續討論剛剛那件」：上一場的 id，總結與最後幾句帶進來、出席的人接著來 */
  fromMeeting?: string | null
}

export interface TeamMeetingInput {
  kind: TeamKind
  topic?: string
  host?: string
  members: string[]
  /** 每位員工的數據（放進他的提示詞） */
  packs?: Record<string, string>
  /** 幾輪、每輪說什麼 */
  stages?: string[]
}

type Dispatched = { item: WrapItem; result: string; taskId?: string | null; approvalId?: string | null }

const defaultStages = (locale: Locale): Record<TeamKind, string[]> => {
  const t = tr(M, locale)
  return {
    standup: [t('stage_standup')],
    ideation: [t('stage_ideation1'), t('stage_ideation2')],
    emergency: [t('stage_emergency1'), t('stage_emergency2')],
  }
}

export function createMeetingRooms(o: MeetingRoomsOptions) {
  const core = o.core
  const store = core.store
  const now = o.now ?? (() => new Date())
  const iso = () => now().toISOString()
  const deciders = core.project.deciders
  const locale = core.project.locale
  const t = tr(M, locale)
  const sep = locale === 'en' ? ': ' : '：'
  const listSep = locale === 'en' ? ', ' : '、'
  const labelOf = (kind: string) => meetingLabel(kind, locale)
  const ROOMS_BUSY = roomsBusyText(locale)
  const nameOf = (id: string) => core.getRole(id)?.title ?? id
  const isAgent = (id: string) => !!core.getRole(id)
  const teamHost = (k: TeamKind) => o.teamHosts?.[k] ?? (k === 'ideation' ? (isAgent('cmo') ? 'cmo' : 'coo') : 'coo')

  const post = (m: MeetingRow, kind: MeetingMessageRow['kind'], text: string, meta?: Record<string, unknown>, speaker: string = m.host) =>
    store.insertMeetingMessage({ meeting_id: m.id, speaker, kind, text, meta: (meta ?? null) as never })

  async function load(id: string): Promise<MeetingRow> {
    const m = await store.getMeeting(id)
    if (!m) throw new Error(t('notFound'))
    return m
  }

  async function setTyping(id: string, agent: string, on: boolean) {
    const m = await store.getMeeting(id)
    if (!m || m.status !== 'open') return
    const typing = on ? [...new Set([...(m.typing ?? []), agent])] : (m.typing ?? []).filter((x) => x !== agent)
    await store.updateMeeting(id, { typing })
  }

  /** 一位 AI 說一段（打字中標記給辦公室演出）；沒有 runner 或額度用完回 null */
  async function ai(m: MeetingRow, agent: string, purpose: string, system: string, user: string, maxTokens = 500): Promise<string | null> {
    if (!o.runner) return null
    if (o.guard && !(await o.guard.allowed()).ok) return null
    await setTyping(m.id, agent, true)
    try {
      const r = await o.runner({ agentId: agent, purpose, system, user, tier: 'fast', difficulty: 'light', maxTokens })
      await o.guard?.record({ agentId: agent, purpose, model: r.model, via: r.via, costUsd: r.costUsd, difficulty: r.difficulty ?? 'light', inputTokens: r.inputTokens, outputTokens: r.outputTokens, ok: true })
      return r.text?.trim() || null
    } catch (e) {
      // 失敗也記一筆（ok=false、不算額度），用量報告的成功率才準
      await o.guard?.record({ agentId: agent, purpose, difficulty: 'light', ok: false, error: e instanceof Error ? e.message : String(e) }).catch(() => undefined)
      return null
    } finally {
      await setTyping(m.id, agent, false)
    }
  }

  const transcript = (msgs: MeetingMessageRow[]) => msgs.filter((x) => x.kind === 'say' || x.kind === 'system').slice(-30).map((x) => `${isAgent(x.speaker) ? nameOf(x.speaker) : x.speaker}${sep}${x.text}`).join('\n')

  function speakerPrompt(m: MeetingRow, agent: string, extra = '') {
    const role = core.getRole(agent)
    return t('speaker', { project: core.project.name, title: role?.title ?? agent, dept: role?.department ?? '', label: labelOf(m.kind) ?? m.kind, topic: m.topic, extra })
  }

  /** 讓一位 AI 員工回一句（沒有 AI 用固定句） */
  async function speak(m: MeetingRow, agent: string, extra: string, fallback: string, meta?: Record<string, unknown>) {
    const msgs = await store.listMeetingMessages(m.id)
    const raw = await ai(m, agent, `team:meeting:${m.kind}`, speakerPrompt(m, agent, extra), t('recentTalk', { s: transcript(msgs) || t('noTalk') }))
    return post(m, 'say', (raw ?? fallback).slice(0, 600), meta, agent)
  }

  /** 真人這句叫到誰（@代號或職稱）；沒叫到回主持人 */
  function addressed(m: MeetingRow, text: string): string {
    const members = [...new Set([m.host, ...m.attendees])]
    for (const a of members) {
      const title = core.getRole(a)?.title
      if (text.includes(`@${a}`) || (title && text.includes(title))) return a
    }
    return m.host
  }

  // ───────────────────────────── 散會整理 ─────────────────────────────

  async function dispatchItems(m: MeetingRow, w: WrapUp): Promise<Dispatched[]> {
    const label = labelOf(m.kind) ?? t('meetingWord')
    const out: Dispatched[] = []
    for (const it of w.items) {
      if (!isAgent(it.to)) { out.push({ item: it, result: t('noSuchAgent', { s: it.to }) }); continue }
      if (it.ownerType) {
        // 同意後真的派出去：後續動作＝主持人派任務給負責人（delegate_task，同意那一刻走 act 的同一條路執行）
        const followup = {
          action: 'delegate_task',
          input: { to: it.to, title: t('actionTitle', { label, title: it.title }).slice(0, 200), detail: it.detail || null, type: 'meeting_action', dueHours: it.dueHours, payload: { meeting_id: m.id, meeting_kind: m.kind, decision: w.decision.slice(0, 300), owner_type: it.ownerType } },
        }
        const r = await core.act(m.host, 'escalate_to_owner', {
          proposal: t('escProposal', { label, topic: m.topic, who: nameOf(it.to), title: it.title, detail: it.detail }).slice(0, 600), reason: it.ownerType, followup,
          decision: { type: it.ownerType, title: t('escTitle', { who: nameOf(it.to), title: it.title }).slice(0, 120), why: t('escWhy', { label, s: w.decision }).slice(0, 600), effect: t('escEffect', { who: nameOf(it.to), s: it.detail || it.title }).slice(0, 600), scope: t('escScope', { s: it.title }).slice(0, 200), revertible: false },
        }, { summary: t('escSummary', { s: it.title }).slice(0, 200), approvalTtlMs: 3 * 86_400_000 })
        out.push({ item: it, result: r.status === 'awaiting_approval' ? t('sentToOwner') : t('notSent', { s: r.status === 'blocked' ? r.reason : r.status }), approvalId: r.status === 'awaiting_approval' ? r.approvalId : null })
        continue
      }
      try {
        const { id } = await core.createTask({
          createdBy: m.host, assignee: it.to, type: 'meeting_action', title: t('actionTitle', { label, title: it.title }).slice(0, 200), dueHours: it.dueHours,
          payload: { detail: it.detail, meeting_id: m.id, meeting_kind: m.kind, decision: w.decision.slice(0, 300) },
        })
        out.push({ item: it, result: t('assigned', { n: Math.round(it.dueHours / 24) }), taskId: id })
      } catch (e) {
        out.push({ item: it, result: t('notAssigned', { s: (e as Error).message.slice(0, 80) }) })
      }
    }
    return out
  }

  async function defaultPostBack(m: MeetingRow, text: string, draft: boolean) {
    if (!m.pm_command_id) return
    const cmd = await store.getPmCommand(m.pm_command_id)
    if (!cmd) return
    await store.insertPmCommand({
      text: t('fromMeeting', { s: m.topic }).slice(0, 500), source: 'meeting', target: cmd.target, status: 'done',
      reply: draft ? text : t('postBackSummary', { s: text }),
      created_by: cmd.created_by, created_by_owner: cmd.created_by_owner, created_by_permissions: cmd.created_by_permissions,
      meta: { from_meeting: m.id, ...(draft ? { meeting_draft: true } : {}) },
    })
  }

  /**
   * 散會整理（討論會議、團隊會議共用）。同一場只做一次（outcome 條件更新搶）。回 true＝這次有散會。
   * 討論會議沒人在場散的（老闆離席）：不建待確認、不派任務，草案貼回 PM 對話，老闆說「照這個做」才派（confirmDraft）。
   */
  async function wrapUp(id: string, opt: { idle?: boolean; by?: string } = {}): Promise<boolean> {
    const m0 = await store.getMeeting(id)
    if (!m0 || m0.status !== 'open' || m0.kind === 'decisions') return false
    if (!(await store.updateMeeting(id, { outcome: t('wrapping') },{ ifStatus: 'open', ifOutcomeNull: true }))) return false
    try {
      await wrapUpInner(id, opt)
    } catch (e) {
      // 整理到一半出錯（檢查器、AI、派任務…）：一定要散會，不然會議室永遠被佔著（outcome 已經寫了「整理結論中」，說話與巡查都進不來）
      const cur = await store.getMeeting(id)
      if (cur?.status === 'open') {
        await store.updateMeeting(id, { status: 'closed', closed_reason: opt.idle ? 'idle' : 'end', closed_at: iso(), outcome: t('wrapFailedOutcome'), typing: [] }).catch(() => false)
        await post(cur, 'summary', t('wrapFailed', { s: (e instanceof Error ? e.message : String(e)).slice(0, 120) }),{ wrap_error: true }, 'system').catch(() => null)
      }
      await drainQueue().catch(() => null)
    }
    return true
  }

  async function wrapUpInner(id: string, opt: { idle?: boolean; by?: string }): Promise<void> {
    const m = (await store.getMeeting(id))!
    if (opt.by) await post(m, 'system', t('endBy', { s: opt.by }), undefined, 'system')
    if (opt.idle) await post(m, 'system', t('endIdle'), undefined, 'system')
    const members = [...new Set([m.host, ...m.attendees])].filter(isAgent)
    const msgs = await store.listMeetingMessages(id)
    const ctx = ((m.context as { lines?: string[] } | null)?.lines ?? [])
    const system = wrapPrompt({ project: core.project.name, hostName: nameOf(m.host), kind: m.kind, topic: m.topic, members: members.map((a) => ({ id: a, name: nameOf(a) })), ownerTypes: core.project.ownerTypes, context: m.kind === 'discussion' ? ctx : undefined, locale })
    const hist = transcript(msgs) || t('noSpeech')
    let w = parseWrapUp((await ai(m, m.host, 'team:meeting:wrapup', system, hist, 900)) ?? '', members, core.project.ownerTypes)
    let blocked = ''
    if (w && o.checker) {
      const texts = (x: WrapUp) => [x.decision, ...x.items.map((i) => `${i.title} ${i.detail}`), x.pending].join('\n')
      let q = await o.checker.check({ text: texts(w), kind: 'pm_plan', agentId: m.host })
      if (!q.ok) {
        const w2 = parseWrapUp((await ai(m, m.host, 'team:meeting:wrapup', `${system}${t('recheck', { s: q.problems.join(t('problemSep')) })}`, hist, 900)) ?? '', members, core.project.ownerTypes)
        if (w2) { w = w2; q = await o.checker.check({ text: texts(w2), kind: 'pm_plan', agentId: m.host }) }
        if (!q.ok) blocked = t('checkBlocked')
      }
    }
    if (!w) { w = { decision: t('noWrap'), items: [], pending: t('noWrapPending'), ideas: [] }; blocked = blocked || t('noConclusion') }
    const draft = m.kind === 'discussion' && !!opt.idle
    const done = blocked || draft ? [] : await dispatchItems(m, w)
    if (!blocked && !draft && m.kind === 'ideation' && w.ideas.length && o.onIdeas) await o.onIdeas(w.ideas, m).catch(() => undefined)
    const text = draft ? draftText(w, nameOf, locale) : wrapUpText(w, done, nameOf, { idle: opt.idle, blocked, locale })
    const agenda = (m.agenda as AgendaItem[]).map((a) => ({ ...a, status: 'skipped' as const, result: w!.decision.slice(0, 200) }))
    await store.updateMeeting(id, { status: 'closed', closed_reason: opt.idle ? 'idle' : 'end', closed_at: iso(), outcome: w.decision.slice(0, 200), agenda, typing: [] })
    await post(m, 'summary', text, {
      wrap: { decision: w.decision, pending: w.pending, items: done.map((d) => ({ to: d.item.to, title: d.item.title, result: d.result, task_id: d.taskId ?? null, approval_id: d.approvalId ?? null })) },
      ...(draft ? { draft: { decision: w.decision, pending: w.pending, items: w.items, confirmed_at: null, dropped_at: null } } : {}),
    })
    if (m.kind === 'discussion' && o.postBack !== false) await (o.postBack ?? defaultPostBack)(m, text, draft).catch(() => undefined)
    await drainQueue().catch(() => null)
  }

  async function summaryOf(meetingId: string) {
    const msgs = await store.listMeetingMessages(meetingId)
    return [...msgs].reverse().find((x) => x.kind === 'summary') ?? null
  }
  type Draft = { decision: string; pending: string; items: WrapItem[]; confirmed_at: string | null; dropped_at: string | null; confirmed_by?: string }

  /** 老闆回 PM 對話「照這個做」（或改過的 items）：把那場討論會議的草案派出去。只有發起人或決定人；派過一次就不能再派 */
  async function confirmDraft(meetingId: string, by: string, items?: { to: string; title: string; detail?: string; due_days?: number }[]): Promise<{ ok: boolean; message: string; results?: { to: string; title: string; result: string }[] }> {
    const m = await store.getMeeting(meetingId)
    if (!m || m.kind !== 'discussion') return { ok: false, message: t('noDiscussion') }
    if (!isDecider(deciders, by) && m.opened_by !== by) return { ok: false, message: t('onlyOpener') }
    const sum = await summaryOf(meetingId)
    const d = (sum?.meta as { draft?: Draft } | null)?.draft
    if (!sum || !d) return { ok: false, message: t('noDraft') }
    if (d.confirmed_at || d.dropped_at) return { ok: false, message: d.dropped_at ? t('draftDropped') : t('draftDone') }
    await store.updateMeetingMessage(sum.id, { meta: toJson({ ...(sum.meta as Record<string, unknown>), draft: { ...d, confirmed_at: iso(), confirmed_by: by } }) })
    const list: WrapItem[] = items?.length
      ? items.filter((x) => isAgent(String(x.to)) && String(x.title ?? '').trim()).slice(0, 5).map((x) => ({ to: String(x.to), title: String(x.title).slice(0, 120), detail: String(x.detail ?? '').slice(0, 400), dueHours: dueHoursOf(x.due_days), ownerType: sensitiveTextType(`${x.title} ${x.detail ?? ''}`) }))
      : d.items.filter((x) => isAgent(x.to))
    const done = await dispatchItems(m, { decision: d.decision, items: list, pending: d.pending, ideas: [] })
    return { ok: true, message: done.length ? t('dispatched') : t('nothingToDispatch'),results: done.map((x) => ({ to: x.item.to, title: x.item.title, result: x.result })) }
  }

  /** 老闆說那份草案不用了：待辦不派、從「還沒回」清單拿掉 */
  async function dropDraft(meetingId: string, by: string): Promise<boolean> {
    const sum = await summaryOf(meetingId)
    const d = (sum?.meta as { draft?: Draft } | null)?.draft
    if (!sum || !d || d.confirmed_at || d.dropped_at) return false
    await store.updateMeetingMessage(sum.id, { meta: toJson({ ...(sum.meta as Record<string, unknown>), draft: { ...d, dropped_at: iso(), dropped_by: by } }) })
    return true
  }

  /** 這個人發起、還沒確認也沒放棄的草案（新的在前） */
  async function openDrafts(by: string): Promise<{ meeting: MeetingRow; text: string }[]> {
    const out: { meeting: MeetingRow; text: string }[] = []
    for (const m of await store.listMeetings({ kind: 'discussion', openedBy: by, status: 'closed', limit: 10 })) {
      const sum = await summaryOf(m.id)
      const d = (sum?.meta as { draft?: Draft } | null)?.draft
      if (sum && d && !d.confirmed_at && !d.dropped_at) out.push({ meeting: m, text: sum.text })
    }
    return out
  }

  const lastDiscussionOf = async (by: string) => (await store.listMeetings({ kind: 'discussion', openedBy: by, limit: 1 }))[0] ?? null

  // ───────────────────────────── 討論會議 ─────────────────────────────

  async function openDiscussion(p: OpenDiscussionInput): Promise<{ ok: true; id: string; topic: string; attendees: string[] } | { ok: false; busy: boolean; message: string }> {
    const host = p.host && isAgent(p.host) ? p.host : isAgent(o.discussionHost ?? 'pm') ? (o.discussionHost ?? 'pm') : 'coo'
    const staff = [...new Set(p.staff.filter((a) => a !== host && isAgent(a)))].slice(0, 6)
    const lines = (p.lines ?? []).map((l) => l.replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean).slice(-10)
    let topic = p.topic.trim().slice(0, 120) || t('discussTopic')
    let fromMeeting: string | null = null
    if (p.fromMeeting) {
      const prev = await store.getMeeting(p.fromMeeting)
      if (prev) {
        fromMeeting = prev.id
        if (!p.topic.trim()) topic = prev.topic
        const pm = await store.listMeetingMessages(prev.id)
        const summary = [...pm].reverse().find((x) => x.kind === 'summary')?.text ?? ''
        const tail = pm.filter((x) => x.kind === 'say').slice(-6).map((x) => `${isAgent(x.speaker) ? nameOf(x.speaker) : x.speaker}${sep}${x.text.slice(0, 160)}`)
        lines.unshift(t('prevSummary', { topic: prev.topic, s: summary.slice(0, 500) }), ...tail)
        for (const a of prev.attendees) if (a !== host && !staff.includes(a) && isAgent(a) && staff.length < 6) staff.push(a)
      }
    }
    const attendees = [host, ...staff]
    const item: AgendaItem = { decision_id: 'discussion', title: topic, why: lines.slice(-3).join(' ').slice(0, 300), effect: '', scope: '', type: 'discussion', staff: attendees, status: 'discussing', result: null, record: null }
    const r = await store.openMeeting({ kind: 'discussion', opened_by: p.by, host, topic, attendees, agenda: [item], pm_command_id: p.pmCommandId ?? null, context: toJson({ lines, from_meeting: fromMeeting }), participants: { [p.by]: iso() } })
    if (!r.meeting) return { ok: false, busy: true, message: ROOMS_BUSY }
    const m = r.meeting
    await store.updateMeeting(m.id, { last_human_at: iso() })
    await post(m, 'system', t('openDiscussion', { by: p.by, topic, host: nameOf(host), staff: staff.map(nameOf).join(listSep) || t('none') }), undefined, 'system')
    if (lines.length) await post(m, 'system', t('background', { prev: !!fromMeeting, s: lines.slice(-8).join('\n') }), undefined, 'system')
    // 主持人開場、點名一位先說；之後只回真人，不自己一直討論
    const first = staff.length ? nameOf(staff[0]) : ''
    await speak(m, host, t('hostOpen', { first }), t('hostOpenFallback', { topic, first }))
    if (staff.length) await speak(m, staff[0], t('firstSpeak'), t('firstSpeakFallback'))
    return { ok: true, id: m.id, topic, attendees }
  }

  // ───────────────────────────── 說話與巡查 ─────────────────────────────

  /** 真人說話：一定有人回；決定人說「散會」「給結論」＝整理散會。待確認會議交給 decisions */
  async function say(id: string, by: string, text: string): Promise<MeetingMessageRow[]> {
    const m = await load(id)
    if (m.kind === 'decisions') {
      if (!o.decisions) throw new Error(t('noDecisions'))
      return o.decisions.say(id, by, text)
    }
    if (m.status !== 'open' || m.outcome) throw new Error(t('ended'))
    const txt = String(text ?? '').trim()
    if (!txt) throw new Error(t('empty'))
    const before = (await store.listMeetingMessages(id)).at(-1)?.id ?? 0
    await post(m, 'say', txt.slice(0, 2000), undefined, by)
    await store.updateMeeting(id, { participants: { ...(m.participants ?? {}), [by]: iso() }, last_human_at: iso() })
    const intent = parseDecisionIntent(txt)
    if (intent.kind === 'end' || intent.kind === 'conclude') {
      // 散會＝派任務、送待確認：只有決定人（或主持人）說的才算
      if (isDecider(deciders, by) || by === m.host) {
        await wrapUp(id, { by })
        return store.listMeetingMessages(id, before)
      }
      await post(m, 'say', t('endNeedsDecider'), { reply_to: by })
      return store.listMeetingMessages(id, before)
    }
    const who = addressed(m, txt)
    await speak(await load(id), who, t('answerHuman', { by, s: txt.slice(0, 200) }), t('replyFallbackIdeas', { s: m.topic }), { reply_to: by })
    return store.listMeetingMessages(id, before)
  }

  /** 有人在看（畫面輪詢叫） */
  async function seen(id: string, by: string) {
    const m = await load(id)
    if (m.kind === 'decisions') return o.decisions?.seen(id, by)
    if (m.status !== 'open') return
    await store.updateMeeting(id, { participants: { ...(m.participants ?? {}), [by]: iso() }, ...(isAgent(by) ? {} : { last_human_at: iso() }) })
  }

  /** 排程或畫面輪詢叫：30 分鐘沒真人在場就散會（討論會議＝草案貼回 PM 對話、不派） */
  async function tick(id: string): Promise<'closed' | 'idle' | 'concluded' | 'decided'> {
    const m = await load(id)
    if (m.kind === 'decisions') return o.decisions ? o.decisions.tick(id) : 'idle'
    if (m.status !== 'open') return 'closed'
    if (m.outcome) return 'idle'
    const lastHuman = Date.parse(m.last_human_at ?? m.created_at)
    if (now().getTime() - lastHuman > IDLE_CLOSE_MS) {
      await wrapUp(id, { idle: true })
      return 'closed'
    }
    return 'idle'
  }

  /** 所有開著的會議都巡一次（收件匣排程叫） */
  async function sweep(): Promise<{ checked: number; closed: number; started: string | null }> {
    let closed = 0
    const open = await store.listOpenMeetings()
    for (const m of open) if ((await tick(m.id)) === 'closed') closed++
    return { checked: open.length, closed, started: await drainQueue() }
  }

  // ───────────────────────────── 團隊會議 ─────────────────────────────

  /** 站會開場：上次站會的待辦做完沒（主持人先檢查） */
  async function lastStandupTodos(): Promise<string> {
    const since = new Date(now().getTime() - 4 * 86_400_000).toISOString()
    const rows = (await store.listTasks({ type: 'meeting_action', limit: 50 })).filter((t) => t.created_at >= since && (t.payload as { meeting_kind?: string } | null)?.meeting_kind === 'standup').slice(0, 12)
    if (!rows.length) return t('noStandupTodos')
    const st = (s: string) => (s === 'done' ? t('st_done') : s === 'cancelled' ? t('st_cancelled') : s === 'blocked' ? t('st_blocked') : t('st_open'))
    const prefix = new RegExp(`^(${[tr(M, 'zh-TW')('actionTitle', { label: meetingLabel('standup', 'zh-TW')!, title: '' }), tr(M, 'en')('actionTitle', { label: meetingLabel('standup', 'en')!, title: '' })].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`)
    return t('standupTodos', { s: rows.map((r) => t('wrapItem', { who: nameOf(r.assignee), title: r.title.replace(prefix, ''), result: `${st(r.status)}${r.status !== 'done' && r.due_at && +new Date(r.due_at) < now().getTime() ? t('overdue') : ''}` })).join('\n') })
  }

  /** 開一場團隊會議並照輪次跑完；兩間會議室都在用就排隊 */
  async function openTeam(tm: TeamMeetingInput): Promise<{ status: 'done' | 'queued' | 'failed'; meetingId: string | null; decision?: string; items?: { to: string; title: string; result: string }[]; reason?: string }> {
    if (!isTeamKind(tm.kind)) return { status: 'failed', meetingId: null, reason: t('unknownKind', { s: tm.kind }) }
    const host = tm.host && isAgent(tm.host) ? tm.host : teamHost(tm.kind)
    const members = [...new Set(tm.members.filter((a) => a !== host && isAgent(a)))]
    const label = labelOf(tm.kind)!
    const topic = (tm.topic ?? label).slice(0, 120)
    const r = await store.openMeeting({ kind: tm.kind, opened_by: host, host, topic, attendees: [host, ...members], agenda: [{ decision_id: tm.kind, title: topic, why: '', effect: '', scope: '', type: tm.kind, staff: [host, ...members], status: 'discussing', result: null, record: null }] })
    if (!r.meeting) {
      await store.enqueueMeeting({ kind: tm.kind, input: toJson({ ...tm }) })
      return { status: 'queued', meetingId: null, reason: t('queued') }
    }
    const m = r.meeting
    try {
      await post(m, 'system', t('teamStart', { label, topic, host: nameOf(host), staff: members.map(nameOf).join(listSep) || t('none') }), undefined, 'system')
      const opening = tm.kind === 'standup' ? t('openStandup', { s: await lastStandupTodos() })
        : tm.kind === 'ideation' ? t('openIdeation') : t('openEmergency')
      await speak(m, host, `${opening}\n${t('yourData', { s: tm.packs?.[host] ?? t('noData') })}`, t('teamStartFallback', { s: label }))
      for (const st of tm.stages ?? defaultStages(locale)[tm.kind]) {
        for (const a of members) {
          const cur = await store.getMeeting(m.id)
          if (!cur || cur.status !== 'open' || cur.outcome) break // 決定人說散會了
          await speak(cur, a, `${t('round', { s: st })}\n${t('yourData', { s: tm.packs?.[a] ?? t('noData') })}`, t('noProgress'))
        }
      }
      await wrapUp(m.id)
      const fin = await store.getMeeting(m.id)
      const sum = await summaryOf(m.id)
      const items = ((sum?.meta as { wrap?: { items?: { to: string; title: string; result: string }[] } } | null)?.wrap?.items ?? [])
      return { status: 'done', meetingId: m.id, decision: fin?.outcome ?? undefined, items }
    } catch (e) {
      const cur = await store.getMeeting(m.id)
      if (cur?.status === 'open') {
        await store.updateMeeting(m.id, { status: 'closed', closed_reason: 'end', closed_at: iso(), outcome: t('failedOutcome'), typing: [] })
        await post(m, 'summary', t('teamFailed', { s: (e as Error).message.slice(0, 120) }), undefined, 'system')
      }
      return { status: 'failed', meetingId: m.id, reason: (e as Error).message }
    }
  }

  /** 排隊中的團隊會議：有空的會議室就開一場（緊急會議優先）；排超過 6 小時的作廢。收件匣排程與每次散會叫 */
  async function drainQueue(): Promise<string | null> {
    const rows = await store.listMeetingQueue()
    const t = now().getTime()
    for (const r of rows) if (t - Date.parse(r.created_at) > QUEUE_STALE_MS) await store.startQueuedMeeting(r.id, iso())
    const next = queueOrder(rows.filter((r) => t - Date.parse(r.created_at) <= QUEUE_STALE_MS))[0]
    if (!next) return null
    if ((await store.listOpenMeetings()).length >= 2) return null
    if (!(await store.startQueuedMeeting(next.id, iso()))) return null
    const res = await openTeam({ ...(next.input as unknown as TeamMeetingInput), kind: next.kind })
    await store.setQueuedMeetingId(next.id, res.meetingId)
    return res.meetingId
  }

  return { openDiscussion, openTeam, say, seen, tick, sweep, wrapUp, confirmDraft, dropDraft, openDrafts, lastDiscussionOf, drainQueue }
}

export type MeetingRooms = ReturnType<typeof createMeetingRooms>
