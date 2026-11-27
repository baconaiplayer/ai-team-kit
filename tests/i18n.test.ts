/** 語言包：專案設 locale: 'en' 就整套英文；預設 zh-TW；找不到退回 zh-TW；環境變數決定指令列語言 */
import { describe, expect, it } from 'vitest'
import { defineMessages, getLocale, normalizeLocale, setLocale, tr, coreRules } from '../packages/core'
import { setup } from './helpers/setup'

describe('i18n', () => {
  it('取字、退回、語言偵測', () => {
    const M = defineMessages({ hi: { 'zh-TW': '你好', en: 'Hello' }, n: { 'zh-TW': (v: { n: number }) => `${v.n} 件`, en: (v: { n: number }) => `${v.n} items` } })
    expect(tr(M, 'en')('hi')).toBe('Hello')
    expect(tr(M, 'zh-TW')('n', { n: 2 })).toBe('2 件')
    expect(tr(M, 'en')('n', { n: 2 })).toBe('2 items')
    expect(normalizeLocale('zh_TW.UTF-8')).toBe('zh-TW')
    expect(normalizeLocale('en_US.UTF-8')).toBe('en')
    expect(normalizeLocale('fr_FR')).toBeNull()
    expect(getLocale({ AITEAM_LANG: 'en', LANG: 'zh_TW.UTF-8' })).toBe('en')
    expect(getLocale({ LANG: 'en_GB.UTF-8' })).toBe('en')
    expect(getLocale({})).toBe('zh-TW')
    setLocale('en'); expect(getLocale({ LANG: 'zh_TW' })).toBe('en'); setLocale(null)
    expect(coreRules('en')[0]).toMatch(/five owner-authority kinds/)
  })

  it('專案 locale: en → 待確認通知是英文', async () => {
    const s = await setup({ locale: 'en', actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } })
    s.core.registerAction('pay', { run: async () => 1 })
    const r = await s.core.act('ops', 'pay', {}, { summary: 'pay supplier 800' })
    expect(r.status).toBe('awaiting_approval')
    expect(s.notes.at(-1)?.text).toMatch(/^\[Approval [A-F0-9]{6}\] .+ wants to: pay supplier 800\nReply "approve"/)
    expect(s.project.locale).toBe('en')
  })
})
