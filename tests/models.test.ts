/**
 * 依任務難度挑模型：分難度（純規則）、路由（各家混用、掛了換下一個、往上一級找）、各家接頭送對格式。
 */
import { describe, expect, it, vi } from 'vitest'
import { anthropicProvider, classifyDifficulty, createModelRouter, geminiProvider, openaiCompatibleProvider, type Provider } from '../packages/core'
import type { FetchJson } from '../packages/core/models'

describe('classifyDifficulty', () => {
  it('明寫的優先 → 任務類型 → 關鍵字 → 判不出來當一般；失敗過升級；很長的不算簡單', () => {
    expect(classifyDifficulty({ type: 'x', payload: { difficulty: 'heavy' } }).level).toBe('heavy')
    expect(classifyDifficulty({ type: 'deploy_regression' }).level).toBe('heavy')
    expect(classifyDifficulty({ type: 'x', title: '整理上週訂單' }).level).toBe('light')
    expect(classifyDifficulty({ type: 'x', title: '改金流的退款流程' }).level).toBe('heavy')
    expect(classifyDifficulty({ type: 'x', title: '做一個新頁面' }).level).toBe('standard')
    expect(classifyDifficulty({ type: 'x', title: '整理上週訂單', fails: 1 }).level).toBe('standard')
    expect(classifyDifficulty({ type: 'x', title: '整理', payload: { detail: 'x'.repeat(5000) } }).level).toBe('standard')
    expect(classifyDifficulty({ type: 'faq_reply' }, { byType: { faq_reply: 'light' } }).level).toBe('light')
    expect(classifyDifficulty({ type: 'x', title: '寫商品文案' }, { lightWords: ['文案'] }).level).toBe('light')
  })
})

describe('createModelRouter', () => {
  const ok = (name: string): Provider => async (q) => ({ text: `${name}:${q.model}:${q.maxTokens}` })
  const bad: Provider = async () => { throw new Error('額度用完') }
  const base = { agentId: 'ops', purpose: 'p', system: 's', user: 'u' }

  it('照難度挑、各家混用、掛了換同一級的下一個、這一級沒設就往上一級找', async () => {
    const fallbacks: string[] = []
    const run = createModelRouter({
      models: {
        light: [{ provider: 'ollama', model: 'local-small' }, { provider: 'openai', model: 'mini' }],
        standard: [{ provider: 'gemini', model: 'mid' }],
        heavy: [{ provider: 'anthropic', model: 'claude-opus-5-5' }],
      },
      providers: { ollama: bad, openai: ok('openai'), gemini: ok('gemini'), anthropic: ok('anthropic') },
      onFallback: (p) => fallbacks.push(p.from),
    })
    expect(await run({ ...base, tier: 'fast', difficulty: 'light' })).toMatchObject({ text: 'openai:mini:800', model: 'openai/mini', difficulty: 'light' })
    expect(fallbacks).toEqual(['ollama/local-small'])
    expect((await run({ ...base, tier: 'strong', difficulty: 'heavy', maxTokens: 700 })).text).toBe('anthropic:claude-opus-5-5:700')
    expect((await run({ ...base, tier: 'strong' })).model).toBe('gemini/mid') // 沒給難度：strong＝standard
    const onlyHeavy = createModelRouter({ models: { heavy: [{ provider: 'a', model: 'big' }] }, providers: { a: ok('a') } })
    expect(await onlyHeavy({ ...base, tier: 'fast', difficulty: 'light' })).toMatchObject({ model: 'a/big', difficulty: 'heavy' })
    const none = createModelRouter({ models: { light: [{ provider: 'missing', model: 'x' }] }, providers: {} })
    await expect(none({ ...base, tier: 'fast' })).rejects.toThrow(/沒有設定可用的模型/)
  })
})

describe('各家接頭', () => {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = []
  const fetchOf = (reply: unknown): FetchJson => async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    return { ok: true, status: 200, text: async () => JSON.stringify(reply) }
  }
  const q = { model: 'm1', system: '你是 PM', user: '排工作', maxTokens: 500, agentId: 'pm', purpose: 'p' }

  it('Anthropic、OpenAI 相容（含本機 Ollama）、Gemini 送對格式、讀回答', async () => {
    expect((await anthropicProvider({ apiKey: 'k', fetch: fetchOf({ content: [{ type: 'text', text: '好' }], usage: { input_tokens: 3, output_tokens: 1 } }) })(q))).toMatchObject({ text: '好', outputTokens: 1 })
    expect(calls.at(-1)).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', headers: { 'x-api-key': 'k' }, body: { model: 'm1', max_tokens: 500, system: '你是 PM' } })
    expect((await openaiCompatibleProvider({ baseUrl: 'http://localhost:11434/v1/', fetch: fetchOf({ choices: [{ message: { content: '好' } }] }) })(q)).text).toBe('好')
    expect(calls.at(-1)?.url).toBe('http://localhost:11434/v1/chat/completions')
    expect(calls.at(-1)?.headers.Authorization).toBeUndefined() // 本機不用金鑰
    expect(calls.at(-1)?.body.messages).toEqual([{ role: 'system', content: '你是 PM' }, { role: 'user', content: '排工作' }])
    expect((await geminiProvider({ apiKey: 'g', fetch: fetchOf({ candidates: [{ content: { parts: [{ text: '好' }] } }] }) })(q)).text).toBe('好')
    expect(calls.at(-1)).toMatchObject({ headers: { 'x-goog-api-key': 'g' }, body: { generationConfig: { maxOutputTokens: 500 } } })
    expect(calls.at(-1)?.url).not.toMatch(/key=/) // 金鑰不放網址
  })

  it('HTTP 錯誤丟出帶狀態碼的錯（路由會換下一個）', async () => {
    const f: FetchJson = vi.fn(async () => ({ ok: false, status: 429, text: async () => 'rate limited' }))
    await expect(openaiCompatibleProvider({ baseUrl: 'https://api.example.test/v1', apiKey: 'x', fetch: f, label: 'OpenRouter' })(q)).rejects.toThrow('OpenRouter 429：rate limited')
  })
})
