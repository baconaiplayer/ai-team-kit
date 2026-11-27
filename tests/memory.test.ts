/**
 * K2-5：去個資、員工記憶、決定紀錄（被取代的不讀）、checkOutput 掛鉤。
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createInbox, createOutputChecker, createTeamMemory, INBOX_CAPS, INBOX_TOOLS, loadDecisions, registerInboxActions, scrubPii, withOutputCheck, memory as M } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore } from './helpers/harness'
import { setup } from './helpers/setup'

// 金鑰樣式用拼的（掃描器會掃測試檔）
const FAKE_KEY = ['sk', 'ant', 'api03', 'FAKEFAKEFAKEFAKEFAKE'].join('-')
const FAKE_JWT = ['eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiJ4In0', '.', 'sig'].join('')
const FAKE_GH = ['gh', 'p_', 'A'.repeat(36)].join('')

describe('scrubPii：個資一律換成記號', () => {
  const cases: [string, string, RegExp][] = [
    ['信箱', '請寄到 someone.name+x@example.co.uk 給他', /\[信箱\]/],
    ['台灣手機', '電話 0912-345-678 打不通', /\[電話\]/],
    ['國際碼手機', '撥 +886 912 345 678', /\[電話\]/],
    ['市話', '公司 02-23456789', /\[電話\]/],
    ['身分證', '證號 A123456789', /\[身分證\]/],
    ['卡號', '卡 4111 1111 1111 1111 刷不過', /\[卡號\]/],
    ['帳號長數字', '匯到 0071234567890 帳戶', /\[(編號|卡號)\]/],
    ['會員編號', '會員 #28417063 說', /\[會員\]/],
    ['uuid', '任務 1b4e28ba-2fa1-11d2-883f-0016d3cca427 卡住', /\[編號\]/],
    ['LINE id', 'U' + 'a'.repeat(32) + ' 傳來訊息', /\[LINE\]/],
    ['網址參數', '看 https://x.test/p?token=abc123&uid=9 這頁', /token=\[參數\]&uid=\[參數\]/],
    ['金鑰', `用了 ${FAKE_KEY} 這把`, /\[金鑰\]/],
    ['JWT', `權杖 ${FAKE_JWT}`, /\[金鑰\]/],
    ['GitHub 權杖', `token ${FAKE_GH}`, /\[金鑰\]/],
    ['連線字串', 'postgres' + '://user:pw' + '@db.test/x', /\[連線字串\]/],
    ['引號裡的人名', '客人「王小明」說東西壞了', /客人\[某人\]/],
    ['冒號後的人名', '收件人：陳大文', /收件人：\[某人\]/],
  ]
  for (const [name, text, re] of cases) {
    it(name, () => {
      const r = scrubPii(text)
      expect(r.text).toMatch(re)
      expect(r.hits).toBeGreaterThan(0)
      expect(M.looksLikePii(r.text)).toBe(false)
    })
  }
  it('單號前綴由專案設定', () => {
    expect(scrubPii('訂單 ORD-123456 退款', { orderPrefixes: ['ORD'] }).text).toBe('訂單 [單號] 退款')
    expect(scrubPii('訂單 ORD-1234 退款').text).toBe('訂單 ORD-1234 退款')
  })
  it('一般句子不動、短數字不動', () => {
    const s = '週報要在週一早上 9 點前交，三件事做完兩件'
    expect(scrubPii(s)).toEqual({ text: s, hits: 0 })
  })
  it('prepareMemoryText：太短、全被換掉、還像個資的不存', () => {
    expect(M.prepareMemoryText('好')).toMatchObject({ ok: false, reason: 'too_short' })
    expect(M.prepareMemoryText('a@b.co c@d.co')).toMatchObject({ ok: false })
    expect(M.prepareMemoryText('客人 0912345678 的訂單要先查物流再回')).toMatchObject({ ok: true, text: '客人 [電話] 的訂單要先查物流再回' })
  })
  it('safeSummary：一句話去個資，換不乾淨整句省略', () => {
    expect(M.safeSummary('回了 someone@example.com 的信').text).toBe('回了 [信箱] 的信')
    expect(M.safeSummary('處理 3 張單').dropped).toBe(false)
  })
})

describe('決定紀錄', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kit-decisions-'))
  writeFileSync(join(dir, '2026-11-01-no-promise.md'), `---
date: 2026-11-01
code: no-promise
rule: 對外文字不准保證結果
why: 老闆：「不准寫保證」
scope: generic
applies_to: []
priority: 9
check:
  forbid: [保證, 穩賺]
  regex: ["\\\\d+%\\\\s*回本"]
  kinds: [notice, post]
---
人看的補充說明。
`)
  writeFileSync(join(dir, '2026-11-02-old.md'), `---
date: 2026-11-02
code: old-rule
rule: 舊的規則已經不用
superseded_by: new-rule
---
`)
  writeFileSync(join(dir, '2026-11-03-new.md'), `---
date: 2026-11-03
code: new-rule
rule: 公告只寫已經上線的功能
applies_to:
  - ops_pm
  - tag:notice
priority: 7
---
`)
  writeFileSync(join(dir, '2026-11-04-bad.md'), '---\nrule: 沒有日期\n---\n')
  const loaded = loadDecisions(dir)

  it('讀進來、被取代的不讀、格式錯的列出來', () => {
    expect(loaded.decisions.map((d) => d.code).sort()).toEqual(['new-rule', 'no-promise'])
    expect(loaded.superseded).toEqual(['old-rule'])
    expect(loaded.errors).toHaveLength(1)
    const np = loaded.decisions.find((d) => d.code === 'no-promise')!
    expect(np).toMatchObject({ scope: 'generic', priority: 9, check: { forbid: ['保證', '穩賺'], kinds: ['notice', 'post'] } })
    expect(np.check?.regex[0]).toBe('\\d+%\\s*回本')
    expect(loaded.decisions.find((d) => d.code === 'new-rule')?.appliesTo).toEqual(['ops_pm', 'tag:notice'])
  })

  it('selectDecisions：指定給這位或對到 tag 的優先，全員最重要的一定在', () => {
    const forOps = M.selectDecisions(loaded.decisions, 'ops_pm', { type: 'weekly', title: '週報' })
    expect(forOps.map((d) => d.code)).toEqual(['new-rule', 'no-promise'])
    const forOther = M.selectDecisions(loaded.decisions, 'cto', { type: 'build_tool', title: '補工具' })
    expect(forOther.map((d) => d.code)).toEqual(['no-promise'])
    expect(M.selectDecisions(loaded.decisions, 'cto', { type: 'notice', title: '寫公告' }).map((d) => d.code)).toContain('new-rule')
  })

  it('formatDecision 寫出來再讀回去一樣', () => {
    const d = loaded.decisions.find((x) => x.code === 'no-promise')!
    const again = M.parseDecision(d.file, M.formatDecision(d)).decision!
    expect({ ...again, body: '' }).toEqual({ ...d, body: '' })
  })

  it('checkOutput：決定紀錄的 check 欄位變成自動檢查；只管列的種類', async () => {
    const checker = createOutputChecker({ decisions: () => loaded.decisions })
    expect((await checker.check({ text: '保證中', kind: 'notice', agentId: 'x' })).problems[0]).toMatch(/禁用詞「保證」/)
    expect((await checker.check({ text: '三個月 30% 回本', kind: 'post', agentId: 'x' })).ok).toBe(false)
    expect((await checker.check({ text: '保證中', kind: 'prd', agentId: 'x' })).ok).toBe(true)
    checker.register('facts', (o) => (o.text.includes('排行榜') ? ['排行榜還沒上線'] : []))
    checker.register('broken', () => { throw new Error('壞了') })
    const r = await checker.check({ text: '新增排行榜', kind: 'notice', agentId: 'x' })
    expect(r.problems).toEqual(['排行榜還沒上線', '檢查器「broken」出錯：壞了'])
  })

  it('withOutputCheck：錯了帶問題重寫一次，還錯就不發', async () => {
    const checker = createOutputChecker({ decisions: () => loaded.decisions })
    const good = await withOutputCheck(checker, async (fb) => (fb ? '本週新增查詢頁' : '保證好用'), { kind: 'notice', agentId: 'pm' })
    expect(good).toEqual({ ok: true, text: '本週新增查詢頁', rewrote: true })
    const produce = vi.fn(async () => '穩賺不賠')
    const bad = await withOutputCheck(checker, produce, { kind: 'notice', agentId: 'pm' })
    expect(bad.ok).toBe(false)
    expect(produce).toHaveBeenCalledTimes(2)
  })
})

forEachStore((make) => {
  describe('員工記憶接進收件匣', () => {
    it('做完值得記的任務多一則記憶；下一張任務的規劃上下文看得到；個資不進記憶', async () => {
      const h = await make()
      const base = await setup({}, { tools: { ...INBOX_TOOLS, tidy: 'L3' }, dailyCaps: { ...INBOX_CAPS } }, { harness: h })
      const { core, store } = base
      const dir = mkdtempSync(join(tmpdir(), 'kit-dec-'))
      writeFileSync(join(dir, '2026-11-05-rule.md'), '---\ndate: 2026-11-05\ncode: weekly-first\nrule: 週報一律週一中午前交\napplies_to: [ops]\npriority: 6\n---\n')
      const mem = createTeamMemory({ store, decisions: () => loadDecisions(dir).decisions })
      const seen: string[] = []
      const runner: AiRunner = async (req) => {
        seen.push(req.user)
        return { text: JSON.stringify({ plan: 'act', action: 'tidy', input: {}, summary: '整理完' }) }
      }
      const inbox = createInbox({ core, runner, context: mem })
      registerInboxActions(core, inbox)
      inbox.registerToolSpec('tidy', { desc: '整理資料', input: '{}' })
      let fails = 1
      core.registerAction('tidy', { ownerType: null, run: async () => { if (fails-- > 0) throw new Error('資料庫忙 0912345678'); return { ok: 1 } } })
      const t1 = await core.createTask({ createdBy: 'owner', assignee: 'ops', type: 'weekly', title: '整理週報資料' })
      await inbox.runInbox() // 第一次失敗
      await inbox.runInbox() // 第二次成功 → failed_then_ok 值得記
      expect((await store.getTask(t1.id))?.status).toBe('done')
      const mems = await store.listMemories('ops')
      expect(mems).toHaveLength(1)
      expect(mems[0]).toMatchObject({ kind: 'pitfall', source: `task:${t1.id}` })
      expect(mems[0].text).not.toMatch(/0912/)
      await core.createTask({ createdBy: 'owner', assignee: 'ops', type: 'weekly', title: '下週週報' })
      await inbox.runInbox()
      const ctx = seen.at(-1)!
      expect(ctx).toContain('週報一律週一中午前交')
      expect(ctx).toContain('第一次失敗')
      expect((await store.listMemories('ops'))[0].uses).toBeGreaterThan(0)
    })

    it('決定人駁回、改參數同意：記一則老闆偏好；同一句不重複記', async () => {
      const h = await make()
      const holder: { mem?: ReturnType<typeof createTeamMemory> } = {}
      const base = await setup({ actionOwnerTypes: { pay: 'spend' } }, { tools: { pay: 'L1' } }, { harness: h })
      const mem = createTeamMemory({ store: base.store })
      holder.mem = mem
      const core2 = (await import('../packages/core')).createAgentCore({ project: base.project, store: base.store, onOwnerDecision: (p) => mem.learnFromOwnerDecision(p) })
      core2.defineRole(base.core.getRole('ops')!)
      core2.registerAction('pay', { ownerType: null, run: async () => 1 })
      const a = await core2.act('ops', 'pay', { amount: 100 })
      if (a.status !== 'awaiting_approval') throw new Error()
      await core2.reject(a.approvalId, { by: 'owner_a', reason: '金額太高' })
      const b = await core2.act('ops', 'pay', { amount: 100 })
      if (b.status !== 'awaiting_approval') throw new Error()
      await core2.approve(b.approvalId, { by: 'owner_a', editedInput: { amount: 50 } })
      const rows = await base.store.listMemories('ops')
      expect(rows.map((r) => r.kind)).toEqual(['preference', 'preference'])
      expect(rows.some((r) => r.text.includes('金額太高'))).toBe(true)
      expect(rows.some((r) => r.text.includes('「amount」'))).toBe(true)
      const again = await mem.rememberLesson('ops', { kind: 'preference', text: rows[0].text })
      expect(again.status).toBe('merged')
    })
  })
})

describe('模組預設的決定紀錄（decisions/）', () => {
  it('每一則格式都對、都是 generic、任何產業都接那則在', () => {
    const r = loadDecisions('decisions')
    expect(r.errors).toEqual([])
    expect(r.decisions.length).toBeGreaterThanOrEqual(2)
    for (const d of r.decisions) expect(d.scope).toBe('generic')
    const any = r.decisions.find((d) => d.code === 'any-industry')
    expect(any?.rule).toMatch(/任何產業都接/)
    expect(any?.why).toMatch(/2026-11-12/)
  })
})
