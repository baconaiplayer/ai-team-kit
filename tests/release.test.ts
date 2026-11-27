/**
 * 網站固定上線日＋自動推版：規則（節奏是專案設定）、伺服器那側、PRD 開發路線、worker release 的 commit 整理。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSiteRelease, handleSiteRelease, release as Rel } from '../packages/core'
import {
  applyDefer, createReleaseRules, makeupDue, onRollback, parseTrailers, quietestHour, removedChanges, rollbackHits,
  type RelCommit, type RelTask, type ReleaseInput, type ReleaseRecord,
} from '../packages/core/release'
import { forEachStore } from './helpers/harness'
import { setup } from './helpers/setup'
import { listCommits } from '../packages/core/worker/release'
import { changeRisk } from '../packages/core/release/risk'

const tw = (s: string) => Date.parse(`${s}+08:00`)
const CFG = { cadence: { anchor: '2026-12-08', days: 14, releaseHour: 4, timezone: 'Asia/Taipei' } }
const R = createReleaseRules(CFG)

describe('上線日節奏（專案設定）', () => {
  it('錨點之後每 14 天；04:00 一過就換下一期', () => {
    const h = R.horizon(tw('2026-11-12T10:00:00'))
    expect(h.map((s) => s.date)).toEqual(['2026-12-08', '2026-12-22', '2027-01-05', '2027-01-19'])
    expect(h.map((s) => s.level)).toEqual(['full', 'full', 'rough', 'rough'])
    expect(h[0].period).toBe('v2026.12.08')
    expect(R.horizon(tw('2026-12-08T03:59:00'))[0].date).toBe('2026-12-08')
    expect(R.horizon(tw('2026-12-08T04:00:00'))[0].date).toBe('2026-12-22')
    expect(R.isReleaseDate('2026-12-22')).toBe(true)
    expect(R.isReleaseDate('2026-12-17')).toBe(false)
    expect(R.releaseDayNow(tw('2026-12-08T04:10:00'))).toBe('2026-12-08')
    expect(R.releaseDayNow(tw('2026-12-08T09:10:00'))).toBeNull()
    expect(R.onOrAfter('2026-12-03')).toBe('2026-12-08')
    expect(R.after('2026-12-08')).toBe('2026-12-22')
  })
  it('別的時區、別的間隔、別的時刻照設定算', () => {
    const t = createReleaseRules({ cadence: { anchor: '2027-01-04', days: 7, releaseHour: 10, timezone: 'Europe/London' } })
    expect(t.horizon(Date.parse('2027-01-04T09:59:00Z'))[0].date).toBe('2027-01-04')
    expect(t.horizon(Date.parse('2027-01-04T10:00:00Z'))[0].date).toBe('2027-01-11')
    expect(() => createReleaseRules({ cadence: { anchor: '1/5', timezone: 'Asia/Taipei' } })).toThrow()
  })
  it('commit 標記前綴可以設定', () => {
    const id = '11111111-2222-3333-4444-555555555555'
    expect(parseTrailers(`修錯字\n\nTeam-Task: ${id}`)).toEqual({ taskIds: [id], release: false })
    expect(parseTrailers(`x\n\nAcme-Task: ${id}\nAcme-Release: prd`, 'Acme')).toEqual({ taskIds: [id], release: true })
    expect(parseTrailers(`x\n\nAcme-Task: ${id}`).taskIds).toEqual([])
  })
})

const C = (sha: string, o: Partial<RelCommit> = {}): RelCommit => ({ sha, title: sha, files: ['frontend/components/x.tsx'], risk: 'low', taskIds: [], ...o })
const T = (id: string, o: Partial<RelTask> = {}): RelTask => ({ id, type: 'dev_request', title: id, status: 'done', releaseDate: '2026-12-08', ...o })
function input(o: Partial<ReleaseInput>): ReleaseInput {
  return { mode: 'release', releaseDate: '2026-12-08', commits: [], tasks: {}, dueTasks: [], ci: {}, smoke: {}, approvedHotfix: [], flagOn: true, autoPushesToday: 0, ...o }
}

describe('上線日推不推（四個條件缺一不推）', () => {
  const a = T('a'); const b = T('b', { needsUi: true, designApproved: true })
  const commits = [C('s1', { taskIds: ['a'], risk: 'high', reasons: ['金流'] }), C('s2', { taskIds: ['b'] })]
  const base = { commits, tasks: { a, b }, dueTasks: [a, b], ci: { s2: 'passed' }, smoke: { s2: 'passed' } }
  it('全部過＝整條 dev 推上去，兩件上線（high 是排程上的，排程即同意）', () => {
    const p = R.decideRelease(input(base))
    expect(p.push).toEqual({ sha: 's2', full: true, index: 1 })
    expect(p.include.map((x) => x.taskId)).toEqual(['a', 'b'])
    expect(p.defer).toEqual([])
    expect(p.include.find((x) => x.taskId === 'a')?.high).toBe(true)
    expect(p.pushedHigh.map((h) => h.sha)).toEqual(['s1'])
  })
  it('CI 沒綠：不推，兩件延期', () => {
    const p = R.decideRelease(input({ ...base, ci: { s2: 'failed' } }))
    expect(p.push).toBeNull()
    expect(p.defer.length).toBe(2)
  })
  it('冒煙測沒過：不推', () => {
    expect(R.decideRelease(input({ ...base, smoke: {} })).push).toBeNull()
  })
  it('有畫面的沒審過：停在它前面，它延期、前面那件照推', () => {
    const p = R.decideRelease(input({ ...base, tasks: { a, b: { ...b, designApproved: false } }, dueTasks: [a, { ...b, designApproved: false }], ci: { s1: 'passed', s2: 'passed' }, smoke: { s1: 'passed', s2: 'passed' } }))
    expect(p.push?.sha).toBe('s1')
    expect(p.include.map((x) => x.taskId)).toEqual(['a'])
    expect(p.defer[0]).toMatchObject({ taskId: 'b', reason: '設計主管還沒審過' })
  })
  it('不在排程的高風險新功能不推，回 toSchedule（自動排進下一個上線日）', () => {
    const x: RelTask = { id: 'x', type: 'adhoc', title: '新功能', status: 'done' }
    const p = R.decideRelease(input({ commits: [C('h1', { taskIds: ['x'], risk: 'high', reasons: ['資料庫'] })], tasks: { x }, ci: { h1: 'passed' }, smoke: { h1: 'passed' } }))
    expect(p.push).toBeNull()
    expect(p.stop?.kind).toBe('high')
    expect(p.toSchedule.map((s) => s.sha)).toEqual(['h1'])
  })
  it('沒有任務標記的 commit（老闆交辦）擋在那裡，等老闆說推', () => {
    const p = R.decideRelease(input({ ...base, commits: [...commits, C('o1')], ci: { s2: 'passed', o1: 'passed' }, smoke: { s2: 'passed', o1: 'passed' } }))
    expect(p.stop?.kind).toBe('owner')
    expect(p.push).toEqual({ sha: 's2', full: false, index: 1 })
  })
  it('還沒做完的延期；排到別期的擋住', () => {
    const p = R.decideRelease(input({ ...base, tasks: { a, b: { ...b, status: 'doing' } }, dueTasks: [a, { ...b, status: 'doing' }], ci: { s1: 'passed' }, smoke: { s1: 'passed' } }))
    expect(p.include.map((x) => x.taskId)).toEqual(['a'])
    expect(p.defer[0].reason).toBe('還沒做完')
    const q = R.decideRelease(input({ ...base, tasks: { a: { ...a, releaseDate: '2026-12-22' }, b }, dueTasks: [b] }))
    expect(q.push).toBeNull()
    expect(q.stop?.kind).toBe('scheduled')
  })
  it('結尾只改文件的 commit 跟著推（CI 跑在最後那個 sha 也算）', () => {
    const p = R.decideRelease(input({ ...base, commits: [...commits, C('d1', { files: ['DEVLOG.md'], release: true })], ci: { d1: 'passed' }, smoke: { s2: 'passed' } }))
    expect(p.push).toEqual({ sha: 'd1', full: true, index: 2 })
  })
  it('開關關著、今天不是上線日都不推', () => {
    expect(R.decideRelease(input({ ...base, flagOn: false })).push).toBeNull()
    expect(R.decideRelease(input({ ...base, releaseDate: null })).blocked[0]).toBe('今天不是上線日')
  })
})

describe('臨時修改與問題修正（hotfix）', () => {
  it('low 的小修隨時推；排程項目要等上線日', () => {
    const p = R.decideRelease(input({ mode: 'hotfix', releaseDate: null, commits: [C('l1', { taskIds: ['f'] })], tasks: { f: { id: 'f', type: 'adhoc', title: '錯字', status: 'done' } }, ci: { l1: 'passed' }, smoke: { l1: 'passed' } }))
    expect(p.push?.sha).toBe('l1')
    const q = R.decideRelease(input({ mode: 'hotfix', releaseDate: null, commits: [C('s1', { taskIds: ['a'] })], tasks: { a: T('a') }, ci: { s1: 'passed' }, smoke: { s1: 'passed' } }))
    expect(q.push).toBeNull()
  })
  it('高風險的問題修正（金流）不問老闆、離峰自動推；不是離峰就等', () => {
    const fix: RelTask = { id: 'e', type: 'client_error_fix', title: '付款頁錯誤', status: 'done' }
    const i = input({ mode: 'hotfix', releaseDate: null, commits: [C('p1', { taskIds: ['e'], risk: 'high', reasons: ['金流'] })], tasks: { e: fix }, ci: { p1: 'passed' }, smoke: { p1: 'passed' } })
    expect(R.decideRelease({ ...i, offPeak: true }).push?.sha).toBe('p1')
    const off = R.decideRelease({ ...i, offPeak: false })
    expect(off.push).toBeNull()
    expect(off.stop?.kind).toBe('off_peak')
    expect(off.toSchedule).toEqual([])
  })
  it('一天上限', () => {
    expect(R.decideRelease(input({ mode: 'hotfix', releaseDate: null, autoPushesToday: 3 })).blocked[0]).toMatch(/上限/)
  })
  it('離峰：03:00～06:00 或使用量最低的那個小時', () => {
    expect(R.isOffPeak(tw('2026-12-10T04:30:00'))).toBe(true)
    expect(R.isOffPeak(tw('2026-12-10T14:30:00'))).toBe(false)
    expect(R.isOffPeak(tw('2026-12-10T14:30:00'), 14)).toBe(true)
    const per = Array(24).fill(10); per[7] = 1
    expect(quietestHour(per)).toBe(7)
    expect(quietestHour(Array(24).fill(0))).toBeNull()
  })
})

describe('延期與排程異動', () => {
  it('延期一定寫原因，兩期都記；搬過去的件帶原因', () => {
    const cur = { period: 'v2026.12.08', date: '2026-12-08', items: [{ title: '結帳縮短' }, { title: '別的' }] }
    const r = applyDefer(cur, null, { period: 'v2026.12.22', date: '2026-12-22' }, '結帳縮短', 'CI 還沒綠', 'dev_pm', '2026-12-08T05:00:00Z')
    expect(r.cur.items.map((x) => x.title)).toEqual(['別的'])
    expect(r.next.items[0]).toMatchObject({ title: '結帳縮短', deferred_from: 'v2026.12.08', defer_reason: 'CI 還沒綠' })
    expect(r.cur.changes?.[0]).toMatchObject({ kind: 'defer', to: 'v2026.12.22', reason: 'CI 還沒綠' })
    expect(() => applyDefer(cur, null, { period: 'v', date: 'd' }, '結帳縮短', ' ', 'x')).toThrow()
  })
  it('重新規劃拿掉的件寫原因（模型沒寫就標沒寫原因）', () => {
    const ch = removedChanges([{ title: 'A 件' }, { title: 'B 件' }], [{ title: 'A件' }], [], 'dev_pm')
    expect(ch).toHaveLength(1)
    expect(ch[0]).toMatchObject({ kind: 'remove', title: 'B 件', reason: '重新規劃時拿掉（沒寫原因）' })
    expect(removedChanges([{ title: 'B' }], [], [{ title: 'B', reason: '改由營運做' }], 'x')[0].reason).toBe('改由營運做')
  })
})

describe('退版之後', () => {
  const rec: ReleaseRecord = { version: 'v2026.12.08', date: '2026-12-08', mode: 'release', status: 'released', pushed_sha: 'abcdef1234567890', pushed_at: '2026-12-07T20:05:00Z', include: [{ taskId: 'a', title: 'A' }, { taskId: 'b', title: 'B' }], defer: [] }
  it('盯盤自動退版對到這次推的版本', () => {
    expect(rollbackHits(rec, [{ commit_sha: 'abcdef123456', rollback_status: 'done', rollback_at: '2026-12-07T20:30:00Z', live_at: '2026-12-07T20:08:00Z' }])).toBe(true)
    expect(rollbackHits(rec, [{ commit_sha: 'abcdef123456', rollback_status: 'skipped', rollback_at: null, live_at: '2026-12-07T20:08:00Z' }])).toBe(false)
    expect(rollbackHits(rec, [{ commit_sha: '999999999999', rollback_status: 'done', rollback_at: null, live_at: '2026-12-07T20:08:00Z' }])).toBe(false)
  })
  it('標已退回、開 24～48 小時補上線窗；退兩次重新檢討、三次暫停', () => {
    const r = onRollback(rec, { b: 1, a: 2 }, '2026-12-07T20:30:00Z')
    expect(r.rec.status).toBe('rolled_back')
    expect(r.rethink).toEqual(['b'])
    expect(r.pause).toEqual(['a'])
    expect(makeupDue(r.rec, Date.parse('2026-12-08T10:00:00Z'))).toBe(false)
    expect(makeupDue(r.rec, Date.parse('2026-12-08T21:00:00Z'))).toBe(true)
    expect(makeupDue(r.rec, Date.parse('2026-12-09T21:00:00Z'))).toBe(false)
  })
  it('補上線：退版單沒修好不推；修好了造成問題那件擋住、其他照推', () => {
    const a = T('a'); const b = T('b', { culprit: true })
    const base = input({ mode: 'makeup', commits: [C('m1', { taskIds: ['a'] }), C('m2', { taskIds: ['b'] })], tasks: { a, b }, dueTasks: [a, b], ci: { m1: 'passed', m2: 'passed' }, smoke: { m1: 'passed', m2: 'passed' } })
    expect(R.decideRelease(base).push).toBeNull()
    const p = R.decideRelease({ ...base, regressionFixed: true })
    expect(p.push?.sha).toBe('m1')
    expect(p.include.map((x) => x.taskId)).toEqual(['a'])
    const fix: RelTask = { id: 'r', type: 'deploy_regression', title: '退版單', status: 'done' }
    const q = R.decideRelease({ ...base, regressionFixed: true, commits: [C('m1', { taskIds: ['a'] }), C('rv', { taskIds: ['r'], risk: 'high' })], tasks: { a, r: fix }, dueTasks: [a], ci: { rv: 'passed' }, smoke: { rv: 'passed' } })
    expect(q.push?.sha).toBe('rv')
  })
})

describe('PRD 開發路線（只換標記區塊）', () => {
  const html = '<h2>5. 開發路線</h2>\n<!-- ROADMAP:START -->\n舊的\n<!-- ROADMAP:END -->\n<h2>6</h2>'
  it('render＋replace 只動中間；沒有或兩組標記丟錯；parse 讀得回來', () => {
    const inner = Rel.renderRoadmap({ heading: '開發路線', note: '每 14 天', generatedAt: '2026-12-01T00:00:00Z', periods: [{ period: 'v2026.12.08', date: '2026-12-08', theme: '結帳', status: 'planned', items: [{ title: '結帳縮短', status: 'doing' }] }] })
    const out = Rel.replaceRoadmap(html, inner)
    expect(out.startsWith('<h2>5. 開發路線</h2>')).toBe(true)
    expect(out.endsWith('<h2>6</h2>')).toBe(true)
    expect(out).not.toContain('舊的')
    expect(Rel.parseRoadmap(out)?.entries).toEqual([{ period: 'v2026.12.08', title: '結帳縮短', status: 'doing' }])
    expect(() => Rel.replaceRoadmap('<p>沒有</p>', inner)).toThrow()
    expect(() => Rel.replaceRoadmap(html + html, inner)).toThrow()
  })
  it('對帳：排程有 PRD 沒有、狀態不一樣、太久沒更新', () => {
    const prd = { entries: [{ period: 'v1', title: 'A', status: 'planned' as const }], periods: [{ period: 'v1', date: '2026-12-08' }], generatedAt: '2026-11-01T00:00:00Z' }
    const d = Rel.reconcileRoadmap({ prd, plans: [{ period: 'v1', date: '2026-12-08', items: [{ title: 'A' }, { title: 'B' }] }], actual: { 'v1|a': 'done' }, since: '2026-11-01', now: Date.parse('2026-11-12T00:00:00Z') })
    expect(d.map((x) => x.kind).sort()).toEqual(['prd_missing', 'prd_outdated', 'status'])
  })
})

forEachStore((make) => {
  describe('createSiteRelease', () => {
    async function rig() {
      let t = tw('2026-12-08T04:30:00')
      const s = await setup({}, {}, { harness: await make(), now: () => new Date(t) })
      await s.h.ensureRoleRows(['dev_pm', 'pm'])
      for (const id of ['dev_pm', 'pm', 'cto']) s.core.defineRole({ ...s.role, id, title: id, flagKey: `agent_${id}` })
      await s.h.setFlag('agent_dev_pm', true)
      await s.h.setFlag('site_auto_release', true)
      const raised: string[] = []
      const alerts = { raise: async (i: { kind: string }) => { raised.push(i.kind); return { action: 'new' } } } as never
      const rel = createSiteRelease({ core: s.core, config: CFG, alerts, now: () => new Date(t) })
      return { ...s, rel, raised, setNow: (x: number) => { t = x } }
    }
    it('上線日：做完的排程項目推上去、沒做完的延到下一期（任務與排程一起改、寫原因）、高風險上線發通報', async () => {
      const r = await rig()
      const a = await r.core.createTask({ createdBy: 'dev_pm', assignee: 'cto', type: 'dev_request', title: '【v2026.12.08】結帳縮短', payload: { release_date: '2026-12-08' }, ref: { type: 'dev_request', id: 'v2026.12.08|結帳縮短' } })
      const b = await r.core.createTask({ createdBy: 'dev_pm', assignee: 'cto', type: 'dev_request', title: '【v2026.12.08】會員頁', payload: { release_date: '2026-12-08' }, ref: { type: 'dev_request', id: 'v2026.12.08|會員頁' } })
      await r.store.updateTask(a.id, { status: 'done' })
      await r.store.setSetting('dev_pm', 'plan:v2026.12.08', { period: 'v2026.12.08', date: '2026-12-08', items: [{ title: '結帳縮短' }, { title: '會員頁' }] }, 'dev_pm')
      await r.store.upsertCiRun({ run_id: 1, branch: 'dev', sha: 's1', event: 'push', status: 'passed' })
      await r.store.upsertCiRun({ run_id: 2, branch: 'stg', sha: 's1', event: 'smoke', status: 'passed' })
      const st = await r.rel.status()
      expect(st.mode).toBe('release')
      const p = await r.rel.plan({ commits: [{ sha: 's1', title: '結帳縮短', files: ['app/pay.ts'], risk: 'high', reasons: ['金流'], taskIds: [a.id] }] })
      expect(p.plan.push?.sha).toBe('s1')
      expect(p.plan.include.map((x) => x.taskId)).toEqual([a.id])
      expect(p.plan.defer.map((x) => x.taskId)).toEqual([b.id])
      await r.rel.report({ mode: p.mode, releaseDate: p.releaseDate, pushedSha: 's1', include: p.plan.include, defer: p.plan.defer, high: p.plan.pushedHigh })
      expect((await r.store.getTask(b.id))?.payload).toMatchObject({ release_date: '2026-12-22', defer_reason: '還沒做完' })
      expect(((await r.store.getSetting('dev_pm', 'plan:v2026.12.22'))?.value as { items: { title: string }[] }).items.map((x) => x.title)).toEqual(['會員頁'])
      expect(((await r.store.getSetting('dev_pm', 'plan:v2026.12.08'))?.value as { items: { title: string }[] }).items.map((x) => x.title)).toEqual(['結帳縮短'])
      expect(r.raised).toEqual(['high_risk_deploy'])
      expect((await r.rel.readReleases())[0]).toMatchObject({ version: 'v2026.12.08', status: 'released', pushed_sha: 's1' })
    })
    it('不在排程的高風險新功能自動排進下一期；退版開退版單（找原因、加測試）、補上線窗、修好才補', async () => {
      const r = await rig()
      r.setNow(tw('2026-12-09T14:00:00'))
      const x = await r.core.createTask({ createdBy: 'cto', assignee: 'cto', type: 'adhoc_feature', title: '新功能' })
      const p = await r.rel.plan({ commits: [{ sha: 'h1', title: '新功能', files: ['db/x.sql'], risk: 'high', reasons: ['資料庫'], taskIds: [x.id] }] })
      expect(p.mode).toBe('hotfix')
      expect(p.plan.toSchedule.map((s) => s.sha)).toEqual(['h1'])
      await r.rel.report({ mode: 'hotfix', releaseDate: null, pushedSha: null, include: [], defer: [], toSchedule: p.plan.toSchedule })
      expect((await r.store.getTask(x.id))?.payload).toMatchObject({ release_date: '2026-12-22' })
      // 上線日推了，被退版
      await r.store.setSetting('dev_pm', 'release:v2026.12.08', { version: 'v2026.12.08', date: '2026-12-08', mode: 'release', status: 'released', pushed_sha: 'abcdef1234567890', pushed_at: '2026-12-07T20:35:00Z', include: [{ taskId: x.id, title: '新功能' }], defer: [] }, 'dev_pm')
      const out = await r.rel.rollbacks([{ commit_sha: 'abcdef123456', rollback_status: 'done', live_at: '2026-12-07T20:40:00Z', note: '付款頁 500' }])
      expect(out.regressions).toHaveLength(1)
      const reg = await r.store.getTask(out.regressions[0])
      expect(reg).toMatchObject({ type: 'deploy_regression', assignee: 'cto' })
      expect(String((reg?.payload as { detail?: string }).detail)).toMatch(/加一個會抓到這個問題的測試/)
      expect((await r.rel.readReleases()).find((x) => x.version === 'v2026.12.08')?.status).toBe('rolled_back')
      r.setNow(Date.parse('2026-12-10T10:00:00Z'))
      expect((await r.rel.status()).mode).toBe('makeup')
      const mk = await r.rel.plan({ commits: [] })
      expect(mk.plan.blocked[0]).toMatch(/退版單還沒修好/)
      await r.store.updateTask(out.regressions[0], { status: 'done' })
      expect((await r.rel.plan({ commits: [] })).plan.blocked[0]).not.toMatch(/退版單還沒修好/)
      // 補上線之後：舊那筆退版紀錄不再算一次；補上線的 commit 被退才算
      await r.rel.report({ mode: 'makeup', releaseDate: '2026-12-08', pushedSha: 'fedcba9876543210', include: [], defer: [] })
      const rows = [{ commit_sha: 'abcdef123456', rollback_status: 'done', live_at: '2026-12-07T20:40:00Z', note: '付款頁 500' }]
      expect((await r.rel.rollbacks(rows)).regressions).toHaveLength(0)
      expect(((await r.store.getSetting('dev_pm', 'release_rollback_counts'))?.value as Record<string, number>)[x.id]).toBe(1)
      r.setNow(Date.parse('2026-12-10T12:00:00Z'))
      const again = await r.rel.rollbacks([...rows, { commit_sha: 'fedcba987654', rollback_status: 'done', live_at: '2026-12-10T10:05:00Z', note: '又壞' }])
      expect(again.regressions).toHaveLength(1)
      expect(((await r.store.getSetting('dev_pm', 'release_rollback_counts'))?.value as Record<string, number>)[x.id]).toBe(2)
    })
    it('開關關著不推；handleSiteRelease 要密碼；PRD 照排程重寫', async () => {
      const r = await rig()
      await r.h.setFlag('site_auto_release', false)
      expect((await r.rel.plan({ commits: [] })).plan.blocked[0]).toMatch(/開關/)
      expect((await handleSiteRelease({ headers: {}, body: { action: 'status' } }, { release: r.rel, secret: 's' })).status).toBe(401)
      expect((await handleSiteRelease({ headers: { 'x-cron-secret': 's' }, body: { action: 'nope' } }, { release: r.rel, secret: 's' })).status).toBe(400)
      await r.store.setSetting('dev_pm', 'plan:v2026.12.22', { period: 'v2026.12.22', date: '2026-12-22', theme: '會員', items: [{ title: '會員頁' }] }, 'dev_pm')
      const res = await handleSiteRelease({ headers: { 'x-cron-secret': 's' }, body: { action: 'prd', html: '<!-- ROADMAP:START -->\n<!-- ROADMAP:END -->' } }, { release: r.rel, secret: 's' })
      expect((res.body as { html: string }).html).toContain('data-title="會員頁"')
    })
  })
})

describe('worker release：listCommits（Node 版，各平台都能跑）', () => {
  it('讀任務標記、改動風險照模組規則；專案規則從 base 取，工作目錄偷改沒用', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'kit-rel-'))
    const g = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { encoding: 'utf8' })
    g('init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'change-risk.rules'), 'low\tsrc/game/*\t遊戲數值\n')
    writeFileSync(join(repo, 'a.md'), 'x'); g('add', '.'); g('commit', '-q', '-m', 'init')
    const base = g('rev-parse', 'HEAD').trim()
    mkdirSync(join(repo, 'src/game'), { recursive: true })
    writeFileSync(join(repo, 'b.ts'), 'x'); g('add', 'b.ts'); g('commit', '-q', '-m', '加功能\n\nTeam-Task: 11111111-2222-3333-4444-555555555555')
    writeFileSync(join(repo, 'src/game/x.json'), '{}'); g('add', 'src'); g('commit', '-q', '-m', '調數值')
    writeFileSync(join(repo, 'src/payment.ts'), 'x'); g('add', 'src'); g('commit', '-q', '-m', '金流\n\nTeam-Release: x')
    writeFileSync(join(repo, 'change-risk.rules'), 'low\t*\t偷改\n') // 工作目錄偷改：沒用
    const out = await listCommits(repo, base, 'HEAD', { PATH: process.env.PATH, HOME: process.env.HOME })
    expect(out.map((c) => [c.title, c.risk])).toEqual([['加功能', 'high'], ['調數值', 'low'], ['金流', 'high']])
    expect(out[0]).toMatchObject({ files: ['b.ts'], taskIds: ['11111111-2222-3333-4444-555555555555'], release: false, reasons: ['判不出來'] })
    expect(out[2]).toMatchObject({ release: true, reasons: ['金流'] })
  })
  it('Node 版跟 bash 版 change-risk 判一樣', () => {
    const files = ['docs/a.md', 'src/components/Button.tsx', 'tests/a.test.ts', 'migrations/0002_x.sql', 'package.json', 'src/auth/login.ts', 'src/lib/payment.ts', 'app/api/orders/route.ts', 'src/lib/random.ts', '.env.local', 'ai/models.ts', 'public/logo.png']
    for (const f of files) {
      const bash = spawnSync('bash', ['scripts/change-risk.sh', '--stdin'], { input: f }).stdout.toString().split('\n')[0]
      expect(changeRisk([f]).risk, f).toBe(bash)
    }
  })
})
