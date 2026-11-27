/**
 * 團隊設定匯出／匯入（npx ai-team-kit export-team／import-team）：開新專案可以直接複製一整隊調好的設定。
 * 帶：角色清單（id、職稱、部門）、等級覆寫、開關、KPI 目標。**不帶**：記憶、決定、任務、任何金鑰與資料。
 * 匯出檔一律再過一次去個資（scrubPii），換完還像個資就整份不給。
 *
 * 辦公室接口（officeSnapshot）：工作主機每分鐘把這層樓要的資料（員工、在做什麼、等誰）推給監控中心；不放個資。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import type { ActionLevel } from '../agentCore/types'
import { listPending } from '../owner'
import { looksLikePii, safeSummary } from '../memory/pure'
import { meetingOfficeView, type MeetingOfficeView } from '../meeting/kinds'
import { tr } from '../i18n'
import { TEAM } from './messages'

export const TEAM_EXPORT_VERSION = 1

export interface TeamExport {
  version: number
  exported_at: string
  from: string
  roles: { id: string; title: string; department: string; reportsTo: string }[]
  overrides: { agent_id: string; action: string; level: ActionLevel }[]
  flags: { key: string; enabled: boolean }[]
  kpi_targets: { key: string; target: number; stretch: number }[]
}

export async function exportTeam(core: AgentCore, now = core.now()): Promise<TeamExport> {
  const store = core.store
  const roles = core.allRoles().map((r) => ({ id: r.id, title: r.title, department: r.department, reportsTo: r.reportsTo }))
  const overrides = await store.listLevelOverrides()
  const flags = (await store.listFlags()).map((f) => ({ key: f.key, enabled: !!f.enabled && (f.state == null || f.state === 'on') }))
  const kpi_targets = (await store.listSettings('kpi', 'target:')).map((s) => ({ key: s.key.slice('target:'.length), ...(s.value as { target: number; stretch: number }) })).map((x) => ({ key: x.key, target: Number(x.target), stretch: Number(x.stretch) }))
  const out: TeamExport = { version: TEAM_EXPORT_VERSION, exported_at: now.toISOString(), from: core.project.key, roles, overrides, flags, kpi_targets }
  const text = JSON.stringify(out)
  if (looksLikePii(text.replace(/"exported_at":"[^"]+"/, ''))) throw new Error(tr(TEAM, core.project.locale)('pii'))
  return out
}

/** 匯入：只動這個專案已經有的員工；開關照匯出檔設、等級覆寫照設、KPI 目標照設。回改了什麼 */
export async function importTeam(core: AgentCore, data: TeamExport, by: string): Promise<{ flags: number; overrides: number; kpi: number; skipped: string[] }> {
  const t = tr(TEAM, core.project.locale)
  if (data.version !== TEAM_EXPORT_VERSION) throw new Error(t('version', { v: data.version }))
  const store = core.store
  const skipped: string[] = []
  let flags = 0, overrides = 0, kpi = 0
  for (const f of data.flags) {
    if (!/^[a-z][a-z0-9_]*$/.test(f.key)) { skipped.push(f.key); continue }
    await store.upsertFlag({ key: f.key, enabled: f.enabled, state: f.enabled ? 'on' : 'off' })
    flags++
  }
  for (const o of data.overrides) {
    const role = core.getRole(o.agent_id)
    if (!role || !role.tools[o.action] || role.tools[o.action] === 'L0' || !['L1', 'L2', 'L3'].includes(o.level)) { skipped.push(`${o.agent_id}.${o.action}`); continue }
    await store.setLevelOverride(o.agent_id, o.action, o.level, by, t('importedFrom', { from: data.from }))
    overrides++
  }
  for (const k of data.kpi_targets) {
    await store.setSetting('kpi', `target:${k.key}`, toJson({ target: k.target, stretch: k.stretch, reason: t('importedFrom', { from: data.from }) }), by)
    kpi++
  }
  return { flags, overrides, kpi, skipped }
}

export interface OfficeSnapshot {
  at: string
  project: string
  roster: { id: string; title: string; department: string; reportsTo: string; on: boolean; doing: number; overdue: number }[]
  activity: { agent: string; action: string; summary: string; status: string; at: string }[]
  approvals: { id: string; title: string; type: string; agent: string }[]
  /** 開著的會議（最多兩場、一場一間會議室）：給辦公室畫會議室；不放對話內容 */
  meetings: MeetingOfficeView[]
}

/** 辦公室接口：一層樓要的資料（不放個資；summary 再過一次去個資） */
export async function officeSnapshot(core: AgentCore, now = core.now()): Promise<OfficeSnapshot> {
  const store = core.store
  const open = await store.listTasks({ status: ['todo', 'doing'], notTypes: ['adhoc'], limit: 2000 })
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString()
  const acts = (await store.listActions({ since })).slice(-200)
  const roster = []
  for (const r of core.allRoles()) {
    const mine = open.filter((t) => t.assignee === r.id)
    roster.push({ id: r.id, title: r.title, department: r.department, reportsTo: r.reportsTo, on: await core.isAgentEnabled(r), doing: mine.length, overdue: mine.filter((t) => t.due_at && Date.parse(t.due_at) < now.getTime()).length })
  }
  const label = (a: string) => core.project.toolLabels[a] ?? a
  return {
    at: now.toISOString(),
    project: core.project.key,
    roster,
    activity: acts.map((a) => ({ agent: a.agent_id, action: label(a.action), summary: safeSummary(a.summary ?? '').text.slice(0, 120), status: a.status, at: a.created_at })).reverse(),
    approvals: (await listPending(core)).map((d) => ({ id: d.id, title: d.title, type: d.type, agent: d.agent.id })),
    meetings: await meetingsView(core, now),
  }
}

async function meetingsView(core: AgentCore, now: Date): Promise<MeetingOfficeView[]> {
  const open = await core.store.listOpenMeetings()
  const out: MeetingOfficeView[] = []
  for (const m of open) {
    const last = (await core.store.listMeetingMessages(m.id)).at(-1) ?? null
    out.push(meetingOfficeView(m, last, open.filter((x) => x.id !== m.id), now.getTime()))
  }
  return out
}
