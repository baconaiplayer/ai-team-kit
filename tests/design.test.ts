/**
 * K3-1 設計部：品牌換成假專案的色與 logo 也能畫出五種模板；規則硬擋；三個不同方向（不跟以前的專案重複）；
 * 審畫面只跟這個專案自己的參考站比；畫完自動審、要改的照意見重畫一次。AI 都是假的。
 */
import { describe, expect, it } from 'vitest'
import { design as D, registerDesignTeam, INBOX_TOOLS } from '../packages/core'
import type { AiRunner } from '../packages/core/inbox'
import { forEachStore } from './helpers/harness'
import { baseRole, setup } from './helpers/setup'

const pal = (bg1: string): D.Palette => ({ bg1, bg2: '#101010', text: '#FFFFFF', sub: '#EEEEEE', accent: '#22CC88', accentText: '#002211', panel: '#00000033', panelBorder: '#FFFFFF44', glow: '#22CC8866', glow2: '#2288CC66', dot: '#FFFFFF11', shadow: '#00000066' })
const BRAND: D.BrandConfig = {
  name: '山海咖啡',
  palettes: { brand: pal('#5B3A29'), night: pal('#1E2A3A') },
  logo: 'data:image/png;base64,iVBORw0KGgo=',
  fontFamily: 'Noto Serif TC',
  forbiddenWords: [{ word: '最便宜', fix: '改寫成實際價格' }, { word: '官方', fix: '拿掉', except: ['官方網站'] }],
  competitors: ['某某咖啡'],
  references: [{ name: '參考咖啡館甲', url: 'https://ref-a.example', learn: '菜單照片的留白' }],
}

describe('設計規則與畫圖（純函式）', () => {
  it('五種模板都畫得出來，用的是這個品牌的色、字型與 logo', async () => {
    for (const t of Object.keys(D.DESIGN_TEMPLATES)) {
      const spec = D.normalizeRenderInput(BRAND, { template: t, title: '秋季新豆上市', subtitle: '淺焙衣索比亞', kicker: '限量', body: ['每天現烘'], cta: '來店品嚐', image_urls: ['https://img.example/a.png'] })
      const img = await D.svgRenderer(spec, BRAND)
      expect(img.mime).toBe('image/svg+xml')
      expect([img.width, img.height]).toEqual([D.DESIGN_TEMPLATES[t as D.DesignTemplate].w, D.DESIGN_TEMPLATES[t as D.DesignTemplate].h])
      expect(img.data).toContain('#5B3A29')
      expect(img.data).toContain('Noto Serif TC')
      expect(img.data).toContain(BRAND.logo)
      expect(img.data).toContain('preserveAspectRatio="xMidYMid meet"') // 商品圖不裁切
      expect(img.data).toContain('秋季新豆上市')
    }
    expect((await D.svgRenderer(D.normalizeRenderInput(BRAND, { title: 'x', style: 'night' }), BRAND)).data).toContain('#1E2A3A')
  })
  it('一行塞不下就縮字數；禁止的字與 emoji 會被清掉（例外保留）', () => {
    const spec = D.normalizeRenderInput(BRAND, { template: 'banner', title: '官方推薦：這是一個非常非常非常非常非常非常長的標題（附註）☕', subtitle: '請看官方網站' })
    expect(spec.title).not.toMatch(/官方|☕/)
    expect(D.fitsLine(spec.title, D.TEXT_SPEC.banner.titleMax, D.TEXT_SPEC.banner.titleFs)).toBe(true)
    expect(spec.shortened.length).toBeGreaterThan(0)
    expect(spec.subtitle).toBe('請看官方網站')
    expect(D.templateFromSize('1080x1350')).toBe('ig')
  })
  it('規則硬擋：禁止的字附改法、同業名字、emoji、技術字、假畫面註明、商品圖 object-cover', () => {
    const hits = D.designRuleHits(BRAND, ['全台最便宜', '比某某咖啡好喝', '好喝😋', '看 /api/menu 這裡', '示範資料'], { code: '<img className="object-cover" src={product.image} />' })
    expect(hits).toEqual(expect.arrayContaining(['出現「最便宜」（改寫成實際價格）', '出現同業名字「某某咖啡」', '有 emoji（給客人看的字一個都不要）', '出現「示範資料／即將開放」這類假畫面註明', '商品圖用了 object-cover（一律 object-contain、不裁切）']))
    expect(hits.some((h) => h.includes('技術字'))).toBe(true)
    expect(D.designRuleHits(BRAND, ['歡迎來店'])).toEqual([])
  })
  it('三個方向：要三個、彼此不同、不跟以前專案重複', () => {
    const d = (name: string, fonts: string, colors: string, layout: string, imagery: string) => ({ name, fonts, colors, layout, imagery, summary: name })
    const ok = [d('木質手作', '手寫楷體配細黑', '咖啡棕米白', '大留白單欄', '手繪插畫'), d('都市極簡', '幾何無襯線粗體', '黑白加螢光橘', '網格卡片密排', '高反差攝影'), d('復古報紙', '襯線報刊字', '泛黃紙色墨藍', '多欄報紙排版', '黑白網點照片')]
    expect(D.directionProblems(ok)).toEqual([])
    expect(D.directionProblems(ok.slice(0, 2))[0]).toMatch(/至少要提 3 個/)
    expect(D.directionProblems([ok[0], { ...ok[0], name: '木質手作二' }, ok[2]]).some((p) => p.includes('太像'))).toBe(true)
    expect(D.directionProblems(ok, [{ ...ok[1], name: '上一個專案的極簡' }]).some((p) => p.includes('以前專案'))).toBe(true)
  })
  it('審查提示只放這個專案自己的參考站，不拿其他專案當標準', () => {
    const s = D.reviewSystem(BRAND)
    expect(s).toContain('參考咖啡館甲')
    expect(s).toMatch(/只跟這個專案自己挑的同行業參考站比/)
    expect(s).toMatch(/不拿其他專案/)
    expect(D.reviewSystem({ ...BRAND, references: [] })).toMatch(/還沒挑參考站/)
  })
})

forEachStore((make) => {
  describe('設計部的手', () => {
    it('提方向（第一次太像退回重寫）→ 老闆選定 → 畫圖自動審、要改照意見重畫一次 → approved；Codex 生圖排本機', async () => {
      const h = await make()
      const { core, store } = await setup({}, { id: 'design_lead', title: '設計主管', flagKey: 'agent_design_lead', tools: { ...INBOX_TOOLS, ...D.DESIGN_TOOLS.design_lead } }, { harness: h })
      core.defineRole(baseRole({ id: 'visual_designer', title: '視覺設計師', flagKey: 'agent_visual_designer', tools: { ...D.DESIGN_TOOLS.visual_designer } }))
      await h.ensureRoleRows(['visual_designer'])
      await h.setFlag('agent_visual_designer', true)
      let round = 0
      const seen: string[] = []
      const runner: AiRunner = async (req) => {
        seen.push(req.system)
        if (req.purpose === 'team:design:directions') {
          round++
          const base = [{ name: '木質手作', fonts: '手寫楷體', colors: '咖啡棕米白', layout: '大留白單欄', imagery: '手繪插畫', summary: 'a' }, { name: '都市極簡', fonts: '幾何無襯線', colors: '黑白加螢光橘', layout: '網格卡片', imagery: '高反差攝影', summary: 'b' }]
          return { text: JSON.stringify({ directions: round === 1 ? base : [...base, { name: '復古報紙', fonts: '襯線報刊字', colors: '泛黃紙色墨藍', layout: '多欄報紙', imagery: '黑白網點', summary: 'c' }] }) }
        }
        if (req.purpose === 'team:design:review') return { text: JSON.stringify(req.user.includes('太長了吧') ? { verdict: 'revise', issues: [{ where: '標題', problem: '太長', fix: '改短' }] } : { verdict: 'pass', score: 5, issues: [], summary: '可以' }) }
        if (req.purpose === 'team:design:redraw') return { text: JSON.stringify({ title: '秋季新豆', subtitle: '淺焙' }) }
        return { text: '{}' }
      }
      const team = registerDesignTeam({ core, brand: BRAND, runner })
      const r = await core.act('design_lead', 'propose_directions', {})
      expect(r.status).toBe('done')
      expect(round).toBe(2)
      expect(seen[0]).toMatch(/至少 3 個明顯不同的方向/)
      expect((await team.chooseDirection('都市極簡', 'staff')).ok).toBe(false)
      expect(await team.chooseDirection('都市極簡', 'owner_a')).toMatchObject({ ok: true })
      expect((await team.brandNow()).direction?.name).toBe('都市極簡')
      const d = await core.act('visual_designer', 'render_design', { template: 'square', title: '太長了吧這個標題', subtitle: '副標' })
      if (d.status !== 'done') throw new Error(JSON.stringify(d))
      const res = d.result as { asset_id: number; status: string; redrawn: boolean }
      expect(res).toMatchObject({ status: 'approved', redrawn: true })
      const asset = await store.getDesignAsset(res.asset_id)
      expect(asset).toMatchObject({ kind: 'square', status: 'approved', width: 1080, height: 1080, created_by: 'visual_designer' })
      expect(asset?.data).toContain('秋季新豆')
      expect(seen.some((s) => s.includes('都市極簡'))).toBe(true) // 定案的方向進了設計規則
      // 規則命中一律 revise（沒有 AI 也一樣）
      const team2 = registerDesignTeam({ core, brand: BRAND })
      expect((await team2.review({ title: '全台最便宜', texts: ['x'] })).verdict).toBe('revise')
      expect((await team2.review({ title: '秋季新豆', texts: ['來店品嚐'] }))).toMatchObject({ verdict: 'pass', ai: false })
      const job = await team.queueDesignImage({ prompt: 'warm cafe interior, morning light, no text', width: 1080, height: 1080 })
      expect(job).toMatchObject({ kind: 'design_image', status: 'queued' })
    })
  })
})
