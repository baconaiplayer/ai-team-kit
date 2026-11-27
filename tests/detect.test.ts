/**
 * 自己找 AI、自己接：本機模型（Ollama、LM Studio）、API 金鑰、登入的 CLI；排序先用不另外花錢的；找不到也不會壞。
 */
import { describe, expect, it } from 'vitest'
import { autoModelRouter, detectAi, pickByName, pickBySize } from '../packages/core'
import type { FetchJson } from '../packages/core/models'

type Routes = Record<string, unknown>
/** 假網路：網址 → 回應 JSON；沒列的＝連不上。記下每次呼叫 */
function fakeNet(routes: Routes) {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = []
  const fetch = (async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    calls.push({ url, method: init.method, headers: init.headers ?? {}, body: init.body })
    const hit = Object.keys(routes).find((k) => url.startsWith(k))
    if (!hit) throw new Error('ECONNREFUSED')
    return { ok: true, status: 200, text: async () => JSON.stringify(routes[hit]) }
  }) as unknown as FetchJson
  return { fetch, calls }
}
const noBins = () => null

describe('挑模型', () => {
  it('照名字：小的給簡單、大的給困難、不是聊天的不要', () => {
    expect(pickByName(['text-embedding-3', 'gpt-x-mini', 'gpt-x', 'gpt-x-pro'])).toEqual({ light: 'gpt-x-mini', standard: 'gpt-x', heavy: 'gpt-x-pro' })
    expect(pickByName(['only-one'])).toEqual({ light: 'only-one', standard: 'only-one', heavy: 'only-one' })
    expect(pickByName(['whisper-1'])).toEqual({})
  })
  it('照大小（Ollama 給參數量）', () => {
    expect(pickBySize([{ name: 'big:70b', sizeB: 70 }, { name: 'tiny:1b', sizeB: 1 }, { name: 'mid:8b', sizeB: 8 }, { name: 'nomic-embed-text', sizeB: 0.1 }])).toEqual({ light: 'tiny:1b', standard: 'mid:8b', heavy: 'big:70b' })
  })
})

describe('detectAi', () => {
  it('什麼都沒有：回空表、說明怎麼裝，不會壞', async () => {
    const { fetch } = fakeNet({})
    const r = await detectAi({ env: {}, fetch, findBin: noBins })
    expect(r.sources).toEqual([])
    expect(r.models).toEqual({ light: [], standard: [], heavy: [] })
    expect(r.codingAgent).toBeNull()
    expect(r.summary).toMatch(/沒找到任何 AI/)
    const auto = await autoModelRouter({ env: {}, fetch, findBin: noBins })
    expect(auto.runner).toBeNull()
  })

  it('本機 Ollama＋LM Studio：讀模型清單、照大小分級、標本機', async () => {
    const { fetch } = fakeNet({
      'http://127.0.0.1:11434/api/tags': { models: [{ name: 'qwen:32b', details: { parameter_size: '32.8B' } }, { name: 'llama:3b', details: { parameter_size: '3.2B' } }, { name: 'gemma:12b', details: { parameter_size: '12B' } }] },
      'http://127.0.0.1:1234/v1/models': { data: [{ id: 'local-model-7b' }] },
    })
    const r = await detectAi({ env: {}, fetch, findBin: noBins })
    expect(r.sources.map((s) => [s.id, s.kind])).toEqual([['ollama', 'local'], ['lmstudio', 'local']])
    expect(r.models.light[0]).toEqual({ provider: 'ollama', model: 'llama:3b' })
    expect(r.models.heavy[0]).toEqual({ provider: 'ollama', model: 'qwen:32b' })
    expect(r.models.standard.map((m) => m.provider)).toEqual(['ollama', 'lmstudio'])
  })

  it('排序：訂閱 CLI → 本機 → API；金鑰讀模型清單；使用者指定的蓋過自動挑的', async () => {
    const { fetch, calls } = fakeNet({
      'http://127.0.0.1:11434/api/tags': { models: [{ name: 'small:1b', details: { parameter_size: '1B' } }] },
      'https://api.openai.com/v1/models': { data: [{ id: 'gpt-y-mini' }, { id: 'gpt-y' }, { id: 'gpt-y-pro' }] },
      'https://api.deepseek.com/v1/models': { data: [{ id: 'deepseek-chat' }] },
    })
    const env = { OPENAI_API_KEY: 'sk-test', DEEPSEEK_API_KEY: 'ds-test', KIT_MODEL_OPENAI_HEAVY: 'my-chosen-model' }
    const r = await detectAi({ env, fetch, findBin: (n) => (n === 'claude' ? '/usr/local/bin/claude' : null) })
    expect(r.sources.map((s) => s.id)).toEqual(['claude-cli', 'ollama', 'openai', 'deepseek'])
    expect(r.models.heavy.map((m) => `${m.provider}/${m.model}`)).toEqual(['claude-cli/opus', 'ollama/small:1b', 'openai/my-chosen-model', 'deepseek/deepseek-chat'])
    expect(r.models.light.map((m) => `${m.provider}/${m.model}`)).toEqual(['claude-cli/haiku', 'ollama/small:1b', 'openai/gpt-y-mini', 'deepseek/deepseek-chat'])
    expect(r.codingAgent).toEqual({ id: 'claude', bin: '/usr/local/bin/claude', sandbox: 'verified' })
    expect(calls.find((c) => c.url.startsWith('https://api.openai.com'))?.headers.Authorization).toBe('Bearer sk-test')
    expect(calls.every((c) => c.method === 'GET')).toBe(true) // 偵測只讀清單，不送提示
  })

  it('offline：只看金鑰在不在、不連外（本機伺服器照問）；CLI 沒給模型名＝用它自己的預設', async () => {
    const { fetch, calls } = fakeNet({})
    const r = await detectAi({ env: { ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k2' }, fetch, findBin: (n) => (n === 'codex' ? '/bin/codex' : null), offline: true })
    expect(calls.filter((c) => !c.url.startsWith('http://127.0.0.1'))).toEqual([])
    expect(r.sources.map((s) => s.id)).toEqual(['codex-cli', 'anthropic', 'openai'])
    expect(r.models.standard).toEqual([{ provider: 'codex-cli', model: '' }]) // API 沒查清單又沒指定模型 → 不亂猜
    expect(r.codingAgent).toMatchObject({ id: 'codex', sandbox: 'unverified' })
  })

  it('autoModelRouter：找到的接起來就能用；某一家掛了換下一家', async () => {
    const { fetch } = fakeNet({
      'http://127.0.0.1:11434/api/tags': { models: [{ name: 'tiny:1b', details: { parameter_size: '1B' } }] },
      'http://127.0.0.1:11434/v1/chat/completions': { choices: [{ message: { content: '本機回答' } }] },
    })
    const { runner, found } = await autoModelRouter({ env: {}, fetch, findBin: noBins })
    expect(found.sources.map((s) => s.id)).toEqual(['ollama'])
    expect(await runner!({ agentId: 'a', purpose: 'p', system: 's', user: 'u', tier: 'fast', difficulty: 'light' })).toMatchObject({ text: '本機回答', model: 'ollama/tiny:1b', via: 'subscription' })
  })
})

describe('找 claude：不在 PATH 也找得到（桌面版、編輯器擴充套件、正在 Claude Code 裡跑）', () => {
  it('照順序找、同一處挑最新版、虛擬機用的那個不要', async () => {
    const { findBin } = await import('../packages/core/worker/common')
    const { mkdtempSync, mkdirSync, writeFileSync, chmodSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const mk = (p: string) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, '#!/bin/sh\n'); chmodSync(p, 0o755); return p }
    const exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
    expect(findBin('claude', { PATH: '/nonexistent', HOME: home, USERPROFILE: home })).toBeNull()
    mk(join(home, '.vscode', 'extensions', 'anthropic.claude-code-2.1.9-darwin-arm64', 'resources', 'native-binary', exe))
    const newer = mk(join(home, '.vscode', 'extensions', 'anthropic.claude-code-2.1.10-darwin-arm64', 'resources', 'native-binary', exe))
    expect(findBin('claude', { PATH: '/nonexistent', HOME: home, USERPROFILE: home })).toBe(newer)
    if (process.platform === 'darwin') {
      mk(join(home, 'Library', 'Application Support', 'Claude', 'claude-code-vm', '9.9.9', 'claude'))
      const desktop = mk(join(home, 'Library', 'Application Support', 'Claude', 'claude-code', '2.1.330', 'abc123', 'claude.app', 'Contents', 'MacOS', 'claude'))
      expect(findBin('claude', { PATH: '/nonexistent', HOME: home })).toBe(desktop)
    }
    const running = mk(join(home, 'running', exe))
    expect(findBin('claude', { PATH: '/nonexistent', HOME: home, USERPROFILE: home, CLAUDE_CODE_EXECPATH: running })).toBe(running)
    expect(findBin('codex', { PATH: '/nonexistent', HOME: home })).toBeNull()
  })
})
