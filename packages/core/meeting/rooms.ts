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
import { IDLE_CLOSE_MS, parseDecisionIntent, type AgendaItem } from './agenda'
import {
  MEETING_LABEL, QUEUE_STALE_MS, ROOMS_BUSY_TEXT, dueHoursOf, draftText, isTeamKind, parseWrapUp, queueOrder, sensitiveTextType, wrapPrompt, wrapUpText,
  type TeamKind, type WrapItem, type WrapUp,
} from './kinds'
import type { OwnerMeeting } from './meeting'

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

const DEFAULT_STAGES: Record<TeamKind, string[]> = {
  standup: ['報告昨天做了什麼、今天要做什麼、卡在哪（三句內，有數字附出處）'],
  ideation: ['帶數據提一個點子', '挑戰別人的點子、投票選出最值得做的'],
  emergency: ['你查到的原因與影響範圍', '建議怎麼處理、誰負責'],
}

export function createMeetingRooms(o: MeetingRoomsOptions) {
  const core = o.core
  const store = core.store
  const now = o.now ?? (() => new Date())
  const iso = () => now().toISOString()
  const deciders = core.project.deciders
  const nameOf = (id: string) => core.getRole(id)?.title ?? id
  const isAgent = (id: string) => !!core.getRole(id)
  const teamHost = (k: TeamKind) => o.teamHosts?.[k] ?? (k === 'ideation' ? (isAgent('cmo') ? 'cmo' : 'coo') : 'coo')

  const post = (m: MeetingRow, kind: MeetingMessageRow['kind'], text: string, meta?: Record<string, unknown>, speaker: string = m.host) =>
    store.insertMeetingMessage({ meeting_id: m.id, speaker, kind, text, meta: (meta ?? null) as never })

  async function load(id: string): Promise<MeetingRow> {
    const m = await store.getMeeting(id)
    if (!m) throw new Error('找不到這場會議')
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

  const transcript = (msgs: MeetingMessageRow[]) => msgs.filter((x) => x.kind === 'say' || x.kind === 'system').slice(-30).map((x) => `${isAgent(x.speaker) ? nameOf(x.speaker) : x.speaker}：${x.text}`).join('\n')

  function speakerPrompt(m: MeetingRow, agent: string, extra = '') {
    const role = core.getRole(agent)
    return `你是「${core.project.name}」AI 團隊的「${role?.title ?? agent}」（${role?.department ?? ''}），在「${MEETING_LABEL[m.kind] ?? m.kind}」（${m.topic}）發言。` +
      `120 字內、繁體中文、不客套、不用 emoji；講數字要附出處，查不到說查不到；不要替決定人做決定。${extra ? `\n${extra}` : ''}`
  }

  /** 讓一位 AI 員工回一句（沒有 AI 用固定句） */
  async function speak(m: MeetingRow, agent: string, extra: string, fallback: string, meta?: Record<string, unknown>) {
    const msgs = await store.listMeetingMessages(m.id)
    const raw = await ai(m, agent, `team:meeting:${m.kind}`, speakerPrompt(m, agent, extra), `最近的對話：\n${transcript(msgs) || '（還沒有人說話）'}`)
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
    const label = MEETING_LABEL[m.kind] ?? '會議'
    const out: Dispatched[] = []
    for (const it of w.items) {
      if (!isAgent(it.to)) { out.push({ item: it, result: `沒派成：沒有 ${it.to} 這位員工` }); continue }
      if (it.ownerType) {
        // 同意後真的派出去：後續動作＝主持人派任務給負責人（delegate_task，同意那一刻走 act 的同一條路執行）
        const followup = {
          action: 'delegate_task',
          input: { to: it.to, title: `${label}決議：${it.title}`.slice(0, 200), detail: it.detail || null, type: 'meeting_action', dueHours: it.dueHours, payload: { meeting_id: m.id, meeting_kind: m.kind, decision: w.decision.slice(0, 300), owner_type: it.ownerType } },
        }
        const r = await core.act(m.host, 'escalate_to_owner', {
          proposal: `${label}「${m.topic}」的決議：請${nameOf(it.to)}「${it.title}」。${it.detail}`.slice(0, 600), reason: it.ownerType, followup,
          decision: { type: it.ownerType, title: `${nameOf(it.to)}要做：${it.title}`.slice(0, 120), why: `${label}討論的結論：${w.decision}`.slice(0, 600), effect: `同意後由${nameOf(it.to)}去做：${it.detail || it.title}`.slice(0, 600), scope: `「${it.title}」這一件`.slice(0, 200), revertible: false },
        }, { summary: `會議決議要老闆確認：${it.title}`.slice(0, 200), approvalTtlMs: 3 * 86_400_000 })
        out.push({ item: it, result: r.status === 'awaiting_approval' ? '送老闆待確認' : `沒送成：${r.status === 'blocked' ? r.reason : r.status}`, approvalId: r.status === 'awaiting_approval' ? r.approvalId : null })
        continue
      }
      try {
        const { id } = await core.createTask({
          createdBy: m.host, assignee: it.to, type: 'meeting_action', title: `${label}決議：${it.title}`.slice(0, 200), dueHours: it.dueHours,
          payload: { detail: it.detail, meeting_id: m.id, meeting_kind: m.kind, decision: w.decision.slice(0, 300) },
        })
        out.push({ item: it, result: `已派，${Math.round(it.dueHours / 24)} 天內`, taskId: id })
      } catch (e) {
        out.push({ item: it, result: `沒派成：${(e as Error).message.slice(0, 80)}` })
      }
    }
    return out
  }

  async function defaultPostBack(m: MeetingRow, text: string, draft: boolean) {
    if (!m.pm_command_id) return
    const cmd = await store.getPmCommand(m.pm_command_id)
    if (!cmd) return
    await store.insertPmCommand({
      text: `（來自會議）${m.topic}`.slice(0, 500), source: 'meeting', target: cmd.target, status: 'done',
      reply: draft ? text : `討論會議的總結：\n${text}\n（要接著聊就說「繼續討論剛剛那件」）`,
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
    if (!(await store.updateMeeting(id, { outcome: '整理結論中' }, { ifStatus: 'open', ifOutcomeNull: true }))) return false
    try {
      await wrapUpInner(id, opt)
    } catch (e) {
      // 整理到一半出錯（檢查器、AI、派任務…）：一定要散會，不然會議室永遠被佔著（outcome 已經寫了「整理結論中」，說話與巡查都進不來）
      const cur = await store.getMeeting(id)
      if (cur?.status === 'open') {
        await store.updateMeeting(id, { status: 'closed', closed_reason: opt.idle ? 'idle' : 'end', closed_at: iso(), outcome: '整理失敗', typing: [] }).catch(() => false)
        await post(cur, 'summary', `散會整理失敗：${(e instanceof Error ? e.message : String(e)).slice(0, 120)}。這場沒有派任何待辦，要的話請重開一場。`, { wrap_error: true }, 'system').catch(() => null)
      }
      await drainQueue().catch(() => null)
    }
    return true
  }

  async function wrapUpInner(id: string, opt: { idle?: boolean; by?: string }): Promise<void> {
    const m = (await store.getMeeting(id))!
    if (opt.by) await post(m, 'system', `${opt.by}：散會，請主持人整理結論。`, undefined, 'system')
    if (opt.idle) await post(m, 'system', '會議室超過 30 分鐘沒有人在場，自動散會，主持人整理結論。', undefined, 'system')
    const members = [...new Set([m.host, ...m.attendees])].filter(isAgent)
    const msgs = await store.listMeetingMessages(id)
    const ctx = ((m.context as { lines?: string[] } | null)?.lines ?? [])
    const system = wrapPrompt({ project: core.project.name, hostName: nameOf(m.host), kind: m.kind, topic: m.topic, members: members.map((a) => ({ id: a, name: nameOf(a) })), ownerTypes: core.project.ownerTypes, context: m.kind === 'discussion' ? ctx : undefined })
    const hist = transcript(msgs) || '（沒有人發言）'
    let w = parseWrapUp((await ai(m, m.host, 'team:meeting:wrapup', system, hist, 900)) ?? '', members, core.project.ownerTypes)
    let blocked = ''
    if (w && o.checker) {
      const texts = (x: WrapUp) => [x.decision, ...x.items.map((i) => `${i.title} ${i.detail}`), x.pending].join('\n')
      let q = await o.checker.check({ text: texts(w), kind: 'pm_plan', agentId: m.host })
      if (!q.ok) {
        const w2 = parseWrapUp((await ai(m, m.host, 'team:meeting:wrapup', `${system}\n上一版沒過檢查，改掉這些問題：${q.problems.join('；')}`, hist, 900)) ?? '', members, core.project.ownerTypes)
        if (w2) { w = w2; q = await o.checker.check({ text: texts(w2), kind: 'pm_plan', agentId: m.host }) }
        if (!q.ok) blocked = '結論沒過品質檢查，請再討論一次'
      }
    }
    if (!w) { w = { decision: '主持人沒能整理出結論（AI 沒回或額度用完）。', items: [], pending: '整場的討論還沒有結論', ideas: [] }; blocked = blocked || '沒有結論' }
    const draft = m.kind === 'discussion' && !!opt.idle
    const done = blocked || draft ? [] : await dispatchItems(m, w)
    if (!blocked && !draft && m.kind === 'ideation' && w.ideas.length && o.onIdeas) await o.onIdeas(w.ideas, m).catch(() => undefined)
    const text = draft ? draftText(w, nameOf) : wrapUpText(w, done, nameOf, { idle: opt.idle, blocked })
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
    if (!m || m.kind !== 'discussion') return { ok: false, message: '找不到那場討論會議' }
    if (!isDecider(deciders, by) && m.opened_by !== by) return { ok: false, message: '只有發起人或決定人可以確認' }
    const sum = await summaryOf(meetingId)
    const d = (sum?.meta as { draft?: Draft } | null)?.draft
    if (!sum || !d) return { ok: false, message: '那場會議沒有待確認的草案（可能已經在會議裡派過了）' }
    if (d.confirmed_at || d.dropped_at) return { ok: false, message: d.dropped_at ? '這份草案已經放棄了' : '這份草案已經派過了' }
    await store.updateMeetingMessage(sum.id, { meta: toJson({ ...(sum.meta as Record<string, unknown>), draft: { ...d, confirmed_at: iso(), confirmed_by: by } }) })
    const list: WrapItem[] = items?.length
      ? items.filter((x) => isAgent(String(x.to)) && String(x.title ?? '').trim()).slice(0, 5).map((x) => ({ to: String(x.to), title: String(x.title).slice(0, 120), detail: String(x.detail ?? '').slice(0, 400), dueHours: dueHoursOf(x.due_days), ownerType: sensitiveTextType(`${x.title} ${x.detail ?? ''}`) }))
      : d.items.filter((x) => isAgent(x.to))
    const done = await dispatchItems(m, { decision: d.decision, items: list, pending: d.pending, ideas: [] })
    return { ok: true, message: done.length ? '已派出' : '沒有待辦可以派', results: done.map((x) => ({ to: x.item.to, title: x.item.title, result: x.result })) }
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
    let topic = p.topic.trim().slice(0, 120) || '討論'
    let fromMeeting: string | null = null
    if (p.fromMeeting) {
      const prev = await store.getMeeting(p.fromMeeting)
      if (prev) {
        fromMeeting = prev.id
        if (!p.topic.trim()) topic = prev.topic
        const pm = await store.listMeetingMessages(prev.id)
        const summary = [...pm].reverse().find((x) => x.kind === 'summary')?.text ?? ''
        const tail = pm.filter((x) => x.kind === 'say').slice(-6).map((x) => `${isAgent(x.speaker) ? nameOf(x.speaker) : x.speaker}：${x.text.slice(0, 160)}`)
        lines.unshift(`上一場（${prev.topic}）的總結：${summary.slice(0, 500)}`, ...tail)
        for (const a of prev.attendees) if (a !== host && !staff.includes(a) && isAgent(a) && staff.length < 6) staff.push(a)
      }
    }
    const attendees = [host, ...staff]
    const item: AgendaItem = { decision_id: 'discussion', title: topic, why: lines.slice(-3).join(' ').slice(0, 300), effect: '', scope: '', type: 'discussion', staff: attendees, status: 'discussing', result: null, record: null }
    const r = await store.openMeeting({ kind: 'discussion', opened_by: p.by, host, topic, attendees, agenda: [item], pm_command_id: p.pmCommandId ?? null, context: toJson({ lines, from_meeting: fromMeeting }), participants: { [p.by]: iso() } })
    if (!r.meeting) return { ok: false, busy: true, message: ROOMS_BUSY_TEXT }
    const m = r.meeting
    await store.updateMeeting(m.id, { last_human_at: iso() })
    await post(m, 'system', `${p.by} 開了討論會議：${topic}。主持：${nameOf(host)}；出席：${staff.map(nameOf).join('、') || '無'}。直接說你的想法；說「給結論」或「散會」，主持人就整理結論、把待辦派給負責的同事。`, undefined, 'system')
    if (lines.length) await post(m, 'system', `背景（${fromMeeting ? '上一場會議與 PM 對話' : 'PM 對話'}）：\n${lines.slice(-8).join('\n')}`, undefined, 'system')
    // 主持人開場、點名一位先說；之後只回真人，不自己一直討論
    await speak(m, host, `你是主持人。開場一句說明要討論什麼${staff.length ? `，點名${nameOf(staff[0])}先說看法` : ''}。`, `今天討論「${topic}」。${staff.length ? `請${nameOf(staff[0])}先說看法。` : '請直接說你的想法。'}`)
    if (staff.length) await speak(m, staff[0], '主持人點你先說，講你的看法與理由。', `我先看一下相關資料，等一下補充。`)
    return { ok: true, id: m.id, topic, attendees }
  }

  // ───────────────────────────── 說話與巡查 ─────────────────────────────

  /** 真人說話：一定有人回；決定人說「散會」「給結論」＝整理散會。待確認會議交給 decisions */
  async function say(id: string, by: string, text: string): Promise<MeetingMessageRow[]> {
    const m = await load(id)
    if (m.kind === 'decisions') {
      if (!o.decisions) throw new Error('沒有接待確認會議')
      return o.decisions.say(id, by, text)
    }
    if (m.status !== 'open' || m.outcome) throw new Error('會議已經結束')
    const t = String(text ?? '').trim()
    if (!t) throw new Error('沒有內容')
    const before = (await store.listMeetingMessages(id)).at(-1)?.id ?? 0
    await post(m, 'say', t.slice(0, 2000), undefined, by)
    await store.updateMeeting(id, { participants: { ...(m.participants ?? {}), [by]: iso() }, last_human_at: iso() })
    const intent = parseDecisionIntent(t)
    if (intent.kind === 'end' || intent.kind === 'conclude') {
      // 散會＝派任務、送待確認：只有決定人（或主持人）說的才算
      if (isDecider(deciders, by) || by === m.host) {
        await wrapUp(id, { by })
        return store.listMeetingMessages(id, before)
      }
      await post(m, 'say', '散會與整理結論要由決定人說。有想法可以繼續講，我會記下來。', { reply_to: by })
      return store.listMeetingMessages(id, before)
    }
    const who = addressed(m, t)
    await speak(await load(id), who, `回答真人剛剛說的（${by}：${t.slice(0, 200)}）。`, `收到，記下來了。關於「${m.topic}」還有其他想法嗎？`, { reply_to: by })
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
    if (!rows.length) return '上次站會沒有待辦。'
    const zh = (s: string) => (s === 'done' ? '做完了' : s === 'cancelled' ? '取消' : s === 'blocked' ? '卡住' : '還沒做完')
    return `上次站會的待辦：\n${rows.map((r) => `・${nameOf(r.assignee)}：${r.title.replace(/^每日站會決議：/, '')}（${zh(r.status)}${r.status !== 'done' && r.due_at && +new Date(r.due_at) < now().getTime() ? '、已逾期' : ''}）`).join('\n')}`
  }

  /** 開一場團隊會議並照輪次跑完；兩間會議室都在用就排隊 */
  async function openTeam(t: TeamMeetingInput): Promise<{ status: 'done' | 'queued' | 'failed'; meetingId: string | null; decision?: string; items?: { to: string; title: string; result: string }[]; reason?: string }> {
    if (!isTeamKind(t.kind)) return { status: 'failed', meetingId: null, reason: `不認得的會議種類：${t.kind}` }
    const host = t.host && isAgent(t.host) ? t.host : teamHost(t.kind)
    const members = [...new Set(t.members.filter((a) => a !== host && isAgent(a)))]
    const topic = (t.topic ?? MEETING_LABEL[t.kind]).slice(0, 120)
    const r = await store.openMeeting({ kind: t.kind, opened_by: host, host, topic, attendees: [host, ...members], agenda: [{ decision_id: t.kind, title: topic, why: '', effect: '', scope: '', type: t.kind, staff: [host, ...members], status: 'discussing', result: null, record: null }] })
    if (!r.meeting) {
      await store.enqueueMeeting({ kind: t.kind, input: toJson({ ...t }) })
      return { status: 'queued', meetingId: null, reason: '兩間會議室都在用，排隊中（緊急會議優先）' }
    }
    const m = r.meeting
    try {
      await post(m, 'system', `${MEETING_LABEL[t.kind]}開始：${topic}。主持：${nameOf(host)}；出席：${members.map(nameOf).join('、') || '無'}。決定人可以隨時插話。`, undefined, 'system')
      const opening = t.kind === 'standup' ? `你是主持人。開場：先逐一檢查上次站會的待辦做完沒（沒做完的點名問卡在哪），再請大家報告。\n${await lastStandupTodos()}`
        : t.kind === 'ideation' ? '你是主持人。開場一句：今天帶數據提點子，等一下互相挑戰、投票。' : '你是主持人。開場一句：說明發生什麼事，請大家先各自查原因，再決定怎麼處理。'
      await speak(m, host, `${opening}\n你的數據：\n${t.packs?.[host] ?? '（沒有）'}`, `${MEETING_LABEL[t.kind]}開始，請大家照順序說。`)
      for (const st of t.stages ?? DEFAULT_STAGES[t.kind]) {
        for (const a of members) {
          const cur = await store.getMeeting(m.id)
          if (!cur || cur.status !== 'open' || cur.outcome) break // 決定人說散會了
          await speak(cur, a, `這一輪：${st}\n你的數據：\n${t.packs?.[a] ?? '（沒有）'}`, '我這邊沒有新的進度。')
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
        await store.updateMeeting(m.id, { status: 'closed', closed_reason: 'end', closed_at: iso(), outcome: '失敗', typing: [] })
        await post(m, 'summary', `會議開到一半失敗：${(e as Error).message.slice(0, 120)}`, undefined, 'system')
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
