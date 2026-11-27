/**
 * 會議室：討論會議（PM 對話開、散會派任務、五種才送待確認、總結貼回 PM 對話、老闆離席貼草案、說照這個做才派）、
 * 兩間會議室、待確認會議最多一場、團隊會議排隊（緊急優先）、AI 分身出席兩場、真人只算一場、辦公室會議室資料。
 */
import { describe, expect, it } from 'vitest'
import { createInbox, createMeetingRooms, createOwnerMeeting, meeting as M, officeSnapshot, registerInboxActions } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore, type Harness } from './helpers/harness'
import { setup } from './helpers/setup'

describe('會議室純函式', () => {
  it('兩間會議室、排隊緊急優先、期限、繼續討論', () => {
    expect(M.freeRoom([])).toBe(1)
    expect(M.freeRoom([1])).toBe(2)
    expect(M.freeRoom([2, 1])).toBeNull()
    const q = M.queueOrder([{ kind: 'standup', created_at: '2026-11-12T01:00:00Z' }, { kind: 'emergency', created_at: '2026-11-12T02:00:00Z' }, { kind: 'ideation', created_at: '2026-11-12T00:30:00Z' }])
    expect(q.map((x) => x.kind)).toEqual(['emergency', 'ideation', 'standup'])
    expect(M.dueHoursOf(5)).toBe(120)
    expect(M.dueHoursOf(99)).toBe(14 * 24)
    expect(M.dueHoursOf(undefined)).toBe(72)
    expect(M.wantsContinue('繼續討論剛剛那件')).toBe(true)
    expect(M.wantsContinue('今天營收多少')).toBe(false)
  })
  it('散會整理：只認出席的員工、五種授權自動標、離席草案', () => {
    const w = M.parseWrapUp('```json\n{"decision":"先做最小版","action_items":[{"to":"cto","title":"做會員分級","due_days":5},{"to":"nobody","title":"x"},{"to":"cto","title":"買付費圖庫","detail":"每月預算 30 美元"}],"pending":"無"}\n```', ['pm', 'cto'], ['spend', 'delete', 'permission', 'customer_rights', 'publish'])!
    expect(w.items.map((i) => i.title)).toEqual(['做會員分級', '買付費圖庫'])
    expect(w.items[0]).toMatchObject({ dueHours: 120, ownerType: null })
    expect(w.items[1].ownerType).toBe('spend')
    expect(w.pending).toBe('')
    const d = M.draftText(w, (id) => id.toUpperCase())
    expect(d.startsWith(M.DRAFT_HEAD)).toBe(true)
    expect(d).toContain('照這個做')
    expect(M.parseWrapUp('沒有 JSON', [], [])).toBeNull()
  })
  it('決定用講的：「照這個做」＝同意、「不用」＝不要、「不要照做」拿不準', () => {
    expect(M.parseDecisionIntent('照這個做').kind).toBe('approve')
    expect(M.parseDecisionIntent('不用').kind).toBe('reject')
    expect(M.parseDecisionIntent('放棄').kind).toBe('reject')
    expect(M.parseDecisionIntent('不要照做').kind).toBe('unsure')
  })
  it('真人同一時間只算一場（看哪一場比較近）；分身在比較晚開的那一場', () => {
    const now = Date.parse('2026-11-12T10:00:10Z')
    const here = [{ name: 'boss_a', seen_at: '2026-11-12T10:00:05Z' }, { name: 'boss_b', seen_at: '2026-11-12T10:00:00Z' }]
    const other = [[{ name: 'boss_b', seen_at: '2026-11-12T10:00:08Z' }]]
    expect(M.presentHere(here, other, now, ['boss_a', 'boss_b'])).toEqual(['boss_a'])
    const a = { id: 'a', room: 1, kind: 'discussion', topic: 't', host: 'pm', attendees: ['pm', 'cto'], created_at: '2026-11-12T09:00:00Z', participants: {} }
    const b = { id: 'b', room: 2, kind: 'standup', topic: 's', host: 'coo', attendees: ['coo', 'cto'], created_at: '2026-11-12T09:30:00Z', participants: { boss_a: '2026-11-12T10:00:05Z' }, typing: ['coo'] }
    expect(M.meetingOfficeView(a, null, [b], now).clones).toEqual([])
    const vb = M.meetingOfficeView(b, { speaker: 'coo', kind: 'conclusion' }, [a], now)
    expect(vb).toMatchObject({ clones: ['cto'], humans: ['boss_a'], speaking: 'coo', typing: ['coo'], waitingOwner: true, room: 2 })
  })
})

const fakeRunner = (wrap: string): AiRunner => async (req) => ({ text: req.purpose === 'team:meeting:wrapup' ? wrap : `${req.agentId}：我的看法是先做小的。`, via: 'subscription' })
const WRAP = '{"decision":"先做最小版會員分級","action_items":[{"to":"cto","title":"做會員分級第一版","detail":"三級、照消費","due_days":5},{"to":"dev_pm","title":"買付費圖庫","detail":"每月預算 30 美元","needs_owner":"spend"}],"pending":""}'

async function rig(h: Harness, runner: AiRunner = fakeRunner(WRAP), extra: { checker?: Parameters<typeof createMeetingRooms>[0]['checker'] } = {}) {
  let t = Date.parse('2026-11-12T02:00:00Z')
  const s = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: h, now: () => new Date(t) })
  await s.h.ensureRoleRows(['pm', 'dev_pm', 'cmo'])
  for (const id of ['pm', 'dev_pm', 'cto', 'coo', 'cmo']) {
    s.core.defineRole({ ...s.role, id, title: `${id}職稱`, flagKey: `agent_${id}`, tools: { escalate_to_owner: 'L1' } })
    await s.h.setFlag(`agent_${id}`, true)
  }
  s.core.registerAction('escalate_to_owner', { ownerType: null, run: async () => ({ approved: true }) })
  s.core.registerAction('pay', { ownerType: null, run: async (i) => i })
  const decisions = createOwnerMeeting({ core: s.core, now: () => new Date(t) })
  const rooms = createMeetingRooms({ core: s.core, decisions, runner, now: () => new Date(t), checker: extra.checker })
  return { ...s, rooms, decisions, advance: (ms: number) => { t += ms } }
}

forEachStore((make) => {
  describe('createMeetingRooms', () => {
    it('討論會議：主持人開場點名一位先說；叫到誰誰回；散會整理派任務、五種才送待確認、總結貼回 PM 對話', async () => {
      const r = await rig(await make())
      const cmd = await r.store.insertPmCommand({ text: '找技術長、開發 PM 一起討論會員分級', created_by: 'owner_a', created_by_owner: true })
      const o = await r.rooms.openDiscussion({ by: 'owner_a', staff: ['cto', 'dev_pm', 'nobody'], topic: '會員分級', lines: ['老闆：想做會員分級'], pmCommandId: cmd.id })
      if (!o.ok) throw new Error('應該開得起來')
      expect(o.attendees).toEqual(['pm', 'cto', 'dev_pm'])
      const msgs = (await r.store.listMeetingMessages(o.id)).filter((m) => m.kind === 'say')
      expect(msgs.map((m) => m.speaker)).toEqual(['pm', 'cto']) // 主持人開場、被點名的先說
      const m0 = (await r.store.getMeeting(o.id))!
      expect(m0).toMatchObject({ kind: 'discussion', room: 1, typing: [] })
      const rep = await r.rooms.say(o.id, 'owner_a', '@dev_pm 你覺得排在哪一期？')
      expect(rep.map((m) => m.speaker)).toEqual(['owner_a', 'dev_pm'])
      await r.rooms.say(o.id, 'owner_a', '散會')
      const m = (await r.store.getMeeting(o.id))!
      expect(m.status).toBe('closed')
      const tasks = await r.store.listTasks({ type: 'meeting_action', limit: 10 })
      expect(tasks.map((x) => [x.assignee, x.title])).toEqual([['cto', '討論會議決議：做會員分級第一版']])
      expect(Date.parse(tasks[0].due_at!) - Date.parse('2026-11-12T02:00:00Z')).toBe(5 * 86_400_000)
      expect((await r.store.listPendingApprovals(new Date(Date.parse('2026-11-12T02:00:00Z')).toISOString())).length).toBe(1) // 花錢那件送待確認
      const back = (await r.store.pmHistory('owner_a', { limit: 5 }))[0]
      expect(back.text).toBe('（來自會議）會員分級')
      expect(back.reply).toContain('先做最小版會員分級')
      expect(back.meta).toMatchObject({ from_meeting: o.id })
      await expect(r.rooms.say(o.id, 'owner_a', '再一句')).rejects.toThrow()
    })

    it('老闆離席 30 分鐘：不派、草案貼回 PM 對話；說照這個做才派、派過不能再派；放棄的不派', async () => {
      const r = await rig(await make())
      const o = await r.rooms.openDiscussion({ by: 'owner_a', staff: ['cto'], topic: '會員分級' })
      if (!o.ok) throw new Error('x')
      r.advance(31 * 60_000)
      expect(await r.rooms.tick(o.id)).toBe('closed')
      expect(await r.store.listTasks({ type: 'meeting_action', limit: 5 })).toHaveLength(0)
      const drafts = await r.rooms.openDrafts('owner_a')
      expect(drafts).toHaveLength(1)
      expect(drafts[0].text.startsWith(M.DRAFT_HEAD)).toBe(true)
      expect((await r.rooms.confirmDraft(o.id, 'stranger')).ok).toBe(false)
      const c = await r.rooms.confirmDraft(o.id, 'owner_a')
      expect(c.ok).toBe(true)
      expect(c.results?.map((x) => x.result)).toEqual(['已派，5 天內']) // dev_pm 沒出席，草案裡不會有他
      expect(await r.store.listTasks({ type: 'meeting_action', limit: 5 })).toHaveLength(1)
      expect((await r.rooms.confirmDraft(o.id, 'owner_a')).message).toMatch(/派過/)
      expect(await r.rooms.openDrafts('owner_a')).toHaveLength(0)
      // 第二場：放棄
      const o2 = await r.rooms.openDiscussion({ by: 'owner_a', staff: ['cto'], topic: '另一件', fromMeeting: o.id })
      if (!o2.ok) throw new Error('x')
      expect(((await r.store.getMeeting(o2.id))!.context as { from_meeting?: string }).from_meeting).toBe(o.id)
      r.advance(31 * 60_000)
      await r.rooms.sweep()
      expect(await r.rooms.dropDraft(o2.id, 'owner_a')).toBe(true)
      expect(await r.rooms.openDrafts('owner_a')).toHaveLength(0)
      expect((await r.rooms.lastDiscussionOf('owner_a'))?.id).toBe(o2.id)
    })

    it('兩間會議室：待確認會議最多一場、第三場回都在用、團隊會議排隊（緊急優先），散會時補開', async () => {
      const r = await rig(await make())
      await r.core.act('ops', 'pay', { amount: 1 }, { summary: '付一筆貨款' })
      const d = await r.decisions.open('owner_a')
      expect(d.meeting.room).toBe(1)
      expect((await r.decisions.open('owner_b')).created).toBe(false)
      const disc = await r.rooms.openDiscussion({ by: 'owner_b', staff: ['cto'], topic: '討論' })
      if (!disc.ok) throw new Error('x')
      expect((await r.store.getMeeting(disc.id))!.room).toBe(2)
      const third = await r.rooms.openDiscussion({ by: 'owner_a', staff: ['cto'], topic: '第三場' })
      expect(third).toMatchObject({ ok: false, busy: true, message: M.ROOMS_BUSY_TEXT })
      expect((await r.rooms.openTeam({ kind: 'standup', members: ['cto'] })).status).toBe('queued')
      r.advance(1000)
      expect((await r.rooms.openTeam({ kind: 'emergency', members: ['cto'], topic: '付款失敗' })).status).toBe('queued')
      // 辦公室：兩場、cto 在第二場是分身
      const snap = await officeSnapshot(r.core, new Date(Date.parse('2026-11-12T02:00:02Z')))
      expect(snap.meetings.map((m) => m.room)).toEqual([1, 2])
      // 討論會議散會 → 補開排隊中的（緊急先）→ 緊急會議跑完又散會 → 再補開站會
      await r.rooms.say(disc.id, 'owner_b', '散會')
      const all = await r.store.listMeetings({ limit: 10 })
      expect(all.filter((m) => m.kind === 'emergency' && m.status === 'closed')).toHaveLength(1)
      expect(all.filter((m) => m.kind === 'standup' && m.status === 'closed')).toHaveLength(1)
      expect(await r.store.listMeetingQueue()).toHaveLength(0)
      const em = all.find((m) => m.kind === 'emergency')!
      expect(em.host).toBe('coo')
      const said = (await r.store.listMeetingMessages(em.id)).filter((x) => x.kind === 'say').map((x) => x.speaker)
      expect(said).toEqual(['coo', 'cto', 'cto']) // 主持人開場、兩輪各說一次
      expect((await r.store.listMeetingMessages(em.id)).at(-1)?.kind).toBe('summary')
    })

    it('散會整理出錯（檢查器丟例外）：一樣散會、會議室空出來，不會永遠被佔著', async () => {
      const r = await rig(await make(), fakeRunner(WRAP), { checker: { check: async () => { throw new Error('檢查器掛了') } } })
      const o = await r.rooms.openDiscussion({ by: 'owner_a', staff: ['cto'], topic: '會員分級' })
      if (!o.ok) throw new Error('x')
      await r.rooms.say(o.id, 'owner_a', '散會')
      const m = (await r.store.getMeeting(o.id))!
      expect(m).toMatchObject({ status: 'closed', outcome: '整理失敗' })
      expect((await r.store.listMeetingMessages(o.id)).at(-1)?.text).toMatch(/散會整理失敗：檢查器掛了/)
      expect(await r.store.listOpenMeetings()).toHaveLength(0)
      expect(await r.store.listTasks({ type: 'meeting_action', limit: 5 })).toHaveLength(0)
    })

    it('只有決定人（或主持人）說散會才整理派任務；其他人說的當一般發言', async () => {
      const r = await rig(await make())
      const o = await r.rooms.openDiscussion({ by: 'owner_a', staff: ['cto'], topic: '會員分級' })
      if (!o.ok) throw new Error('x')
      const rep = await r.rooms.say(o.id, 'intern', '散會')
      expect(rep.at(-1)?.text).toMatch(/要由決定人說/)
      expect((await r.store.getMeeting(o.id))!).toMatchObject({ status: 'open', outcome: null })
      expect(await r.store.listTasks({ type: 'meeting_action', limit: 5 })).toHaveLength(0)
      await r.rooms.say(o.id, 'owner_b', '散會')
      expect((await r.store.getMeeting(o.id))!.status).toBe('closed')
    })

    it('五種授權的會議待辦：同意後真的派任務給負責人（同意後由 X 去做）', async () => {
      const r = await rig(await make())
      for (const id of ['pm', 'dev_pm', 'cto']) Object.assign(r.core.getRole(id)!.tools, { escalate_to_owner: 'L1', delegate_task: 'L3' })
      registerInboxActions(r.core, createInbox({ core: r.core }))
      const o = await r.rooms.openDiscussion({ by: 'owner_a', staff: ['cto', 'dev_pm'], topic: '會員分級' })
      if (!o.ok) throw new Error('x')
      await r.rooms.say(o.id, 'owner_a', '散會')
      const [ap] = await r.store.listPendingApprovals(new Date(Date.parse('2026-11-12T02:00:00Z')).toISOString())
      expect(ap).toMatchObject({ action: 'escalate_to_owner', agent_id: 'pm' })
      expect((await r.store.listTasks({ type: 'meeting_action', limit: 10 })).map((x) => x.assignee)).toEqual(['cto']) // 同意前只有不用問老闆的那件
      expect(await r.core.approve(ap.id, { by: 'owner_a' })).toMatchObject({ status: 'done' })
      const tasks = await r.store.listTasks({ type: 'meeting_action', limit: 10 })
      const bought = tasks.find((x) => x.assignee === 'dev_pm')
      expect(bought).toMatchObject({ title: '討論會議決議：買付費圖庫', status: 'todo' })
      expect(bought?.payload).toMatchObject({ meeting_id: o.id, owner_type: 'spend' })
    })

    it('團隊會議：沒有 AI 用固定句；排超過 6 小時的作廢', async () => {
      const r = await rig(await make(), undefined as never)
      const rooms = createMeetingRooms({ core: r.core, decisions: r.decisions })
      const res = await rooms.openTeam({ kind: 'standup', members: ['cto'] })
      expect(res.status).toBe('done')
      expect(res.decision).toMatch(/沒能整理出結論/)
      expect(await r.store.listTasks({ type: 'meeting_action', limit: 5 })).toHaveLength(0)
      await r.store.enqueueMeeting({ kind: 'standup', input: { kind: 'standup', members: ['cto'] } })
      const stale = createMeetingRooms({ core: r.core, decisions: r.decisions, now: () => new Date(Math.max(Date.now(), Date.parse('2026-11-12T02:00:00Z')) + 7 * 3600_000) })
      expect(await stale.drainQueue()).toBeNull()
      expect(await r.store.listMeetingQueue()).toHaveLength(0)
    })
  })
})
