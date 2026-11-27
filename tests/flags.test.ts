import { describe, expect, it } from 'vitest'
import { featureFlagOn, isFlagRowOn, MemoryStore, syncRoles, defineProject, createAgentCore, CORE_RED_LINES } from '../packages/core'
import { baseRole } from './helpers/setup'
import { forEachStore } from './helpers/harness'

describe('featureFlagOn：查不到＝關', () => {
  it('沒有列、查失敗、enabled false、state 不是 on 都是關', async () => {
    const store = new MemoryStore()
    expect(await featureFlagOn(store, 'nope')).toBe(false)
    expect(await featureFlagOn({ getFlag: async () => { throw new Error('連不上') } }, 'x')).toBe(false)
    store.setFlag('a', false)
    store.setFlag('b', true, 'maintenance')
    store.setFlag('c', true, 'on')
    store.flags.set('d', { key: 'd', enabled: true, state: null })
    expect(await featureFlagOn(store, 'a')).toBe(false)
    expect(await featureFlagOn(store, 'b')).toBe(false)
    expect(await featureFlagOn(store, 'c')).toBe(true)
    expect(await featureFlagOn(store, 'd')).toBe(true)
    expect(isFlagRowOn(null)).toBe(false)
  })
})

forEachStore((make) => {
  describe('featureFlagOn（資料庫）', () => {
    it('沒有列、enabled false、maintenance 都是關；on 是開', async () => {
      const h = await make()
      expect(await featureFlagOn(h.store, 'nope')).toBe(false)
      await h.setFlag('a', false)
      await h.setFlag('b', true, 'maintenance')
      await h.setFlag('c', true, 'on')
      expect(await featureFlagOn(h.store, 'a')).toBe(false)
      expect(await featureFlagOn(h.store, 'b')).toBe(false)
      expect(await featureFlagOn(h.store, 'c')).toBe(true)
    })
  })

  describe('syncRoles', () => {
    it('鏡射職位說明書、補開關（已有的不動）、紅線含核心', async () => {
      const h = await make()
      const project = defineProject({ key: 'demo', name: '示範', deciders: ['owner_a'], flags: [{ key: 'feature_x', enabledByDefault: false }] })
      const core = createAgentCore({ project, store: h.store })
      core.defineRole(baseRole({ id: 'ops', flagKey: 'agent_ops', enabledByDefault: true }))
      core.defineRole(baseRole({ id: 'pm', flagKey: 'agent_pm', enabledByDefault: false }))
      await h.setFlag('agent_pm', true)
      const rep = await syncRoles(h.store, core.allRoles(), project)
      expect(rep.roles).toBe(2)
      expect(rep.flagsKept).toEqual(['agent_pm'])
      expect(rep.flagsInserted.sort()).toEqual(['agent_notify_ops', 'agent_notify_pm', 'agent_ops', 'feature_x'].sort())
      expect((await h.flag('agent_pm'))?.enabled).toBe(true)
      expect((await h.flag('feature_x'))?.enabled).toBe(false)
      expect((await h.role('ops'))?.red_lines).toEqual(expect.arrayContaining([...CORE_RED_LINES]))
      // 再跑一次：員工列更新、開關都不動
      const rep2 = await syncRoles(h.store, core.allRoles(), project)
      expect(rep2.flagsInserted).toEqual([])
    })
  })
})

describe('defineProject', () => {
  it('至少一位決定人、key 格式、紅線只能加', () => {
    expect(() => defineProject({ key: 'demo', name: '示範', deciders: [] })).toThrow()
    expect(() => defineProject({ key: 'Bad Key', name: '示範', deciders: ['a'] })).toThrow()
    const p = defineProject({ key: 'demo', name: '示範', deciders: ['a', 'a'], redLinesExtra: ['x'] })
    expect(p.deciders).toEqual(['a'])
    expect(p.redLines).toEqual(expect.arrayContaining([...CORE_RED_LINES, 'x']))
    expect(p.ownerTypes).toEqual(['spend', 'delete', 'permission', 'customer_rights', 'publish'])
    expect(Object.isFrozen(p)).toBe(true)
  })
  it('職位說明書格式不對會丟錯', () => {
    const core = createAgentCore({ project: defineProject({ key: 'demo', name: '示範', deciders: ['a'] }), store: new MemoryStore() })
    expect(() => core.defineRole(baseRole({ id: 'Bad' }))).toThrow()
    expect(() => core.defineRole(baseRole({ tools: { x: 'L9' as never } }))).toThrow()
    expect(() => core.defineRole(baseRole({ id: 'owner' }))).toThrow()
  })
})
