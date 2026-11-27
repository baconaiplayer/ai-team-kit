import { createAgentCore, defineProject, type AgentRole, type ProjectConfig } from '../../packages/core'
import { memoryHarness, type Harness } from './harness'

export function baseRole(over: Partial<AgentRole> = {}): AgentRole {
  return {
    id: 'ops',
    title: '營運專員',
    department: '營運部',
    reportsTo: 'coo',
    duties: ['處理日常營運'],
    kpis: ['準時完成'],
    schedule: ['每天 09:00'],
    reads: [],
    tools: {},
    dailyCaps: {},
    budgetMonth: 0,
    flagKey: 'agent_ops',
    enabledByDefault: true,
    stage: 'live',
    ...over,
  }
}

export interface SetupOptions {
  harness?: Harness
  now?: () => Date
}

/** 一個專案＋一位員工 ops（開關開著）。員工列（外鍵）預先補 ops／coo／cto */
export async function setup(projectOver: Partial<ProjectConfig> = {}, roleOver: Partial<AgentRole> = {}, o: SetupOptions = {}) {
  const h = o.harness ?? memoryHarness()
  const notes: { text: string; kind?: string }[] = []
  const project = defineProject({
    key: 'demo',
    name: '示範專案',
    deciders: ['owner_a', 'owner_b'],
    notify: (text, meta) => {
      notes.push({ text, kind: meta?.kind })
    },
    ...projectOver,
  })
  if (o.now) h.setClock(o.now)
  const core = createAgentCore({ project, store: h.store, now: o.now })
  const role = core.defineRole(baseRole(roleOver))
  await h.ensureRoleRows([role.id, 'coo', 'cto'])
  await h.setFlag(role.flagKey, true)
  return { core, store: h.store, h, project, role, notes }
}
