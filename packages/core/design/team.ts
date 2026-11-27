/**
 * 設計部三位的「手」：設計主管 design_lead（審、提方向）、UX 設計師 ux_designer（介面規格）、視覺設計師 visual_designer（素材規格、畫圖）。
 *
 *   registerDesignTeam({ core, brand, runner, guard, renderer, previousDirections })
 *
 * - design_review（L3）：先跑規則硬擋（designRuleHits），有 AI 再看文字／規格／圖片 → pass 或 revise＋具體改法；規則命中一律 revise。
 *   比對標準只有這個專案自己挑的同行業參考站（brand.references），不拿其他專案當標準。
 * - propose_directions（L3）：至少三個明顯不同的方向、不跟以前專案的方向重複（沒過帶問題重寫一次）；存 design_lead／directions。
 *   老闆用講的選（chooseDirection，只有決定人）→ 存 design_lead／direction，之後所有設計照它。
 * - design_brief（L3）、write_ui_spec（L3）：只產文字。
 * - render_design（L3）：照版面規則畫成圖（預設零依賴 SVG；專案可注入 PNG 畫法）→ 記 design_assets → 自動審：
 *   通過 approved；要改＝AI 照意見改字重畫一次，還是要改就留 revise＋意見。
 * - queueDesignImage：要背景圖的交給本機生圖（ai_local_jobs kind design_image，訂閱的生圖工具做，不花 API 錢）。
 * 都不上架、不發文、不花錢。
 */
import type { AgentCore } from '../agentCore/core'
import { toJson } from '../agentCore/core'
import type { AiGuard } from '../inbox/aiGuard'
import type { AiRunner } from '../inbox/types'
import { isDecider } from '../owner/deciders'
import type { Json } from '../store/types'
import { normalizeRenderInput, type RenderInput } from './layout'
import { svgRenderer, type DesignRenderer } from './render'
import {
  designRuleHits, designRulesText, directionProblems, directionsSystem, parseJsonObject, reviewSystem,
  type BrandConfig, type DesignDirection, type DesignKind,
} from './rules'

export const DESIGN_TOOLS = {
  design_lead: { design_review: 'L3', propose_directions: 'L3' },
  ux_designer: { write_ui_spec: 'L3', design_review: 'L3' },
  visual_designer: { design_brief: 'L3', render_design: 'L3' },
} as const

export type DesignIssue = { where: string; problem: string; fix: string }
export type DesignReviewInput = { kind?: DesignKind; title: string; texts?: string[]; content?: string; image_urls?: string[]; code?: string; context?: string }
export type DesignReviewResult = { verdict: 'pass' | 'revise'; score: number; issues: DesignIssue[]; summary: string; rule_hits: string[]; ai: boolean }

export interface DesignTeamOptions {
  core: AgentCore
  brand: BrandConfig
  runner?: AiRunner
  guard?: AiGuard
  renderer?: DesignRenderer
  /** 以前專案定過的方向（新專案不准重複） */
  previousDirections?: DesignDirection[]
}

export function registerDesignTeam(o: DesignTeamOptions) {
  const core = o.core
  const store = core.store
  const render = o.renderer ?? svgRenderer

  async function ai(agentId: string, purpose: string, system: string, user: string): Promise<string | null> {
    if (!o.runner) return null
    if (o.guard && !(await o.guard.allowed()).ok) return null
    let r: Awaited<ReturnType<AiRunner>>
    try {
      r = await o.runner({ agentId, purpose, system, user, tier: 'strong', difficulty: 'standard', maxTokens: 2500 })
    } catch (e) {
      await o.guard?.record({ agentId, purpose, difficulty: 'standard', error: e instanceof Error ? e.message : String(e) })
      throw e
    }
    await o.guard?.record({ agentId, purpose, model: r.model, via: r.via, costUsd: r.costUsd, difficulty: r.difficulty ?? 'standard', inputTokens: r.inputTokens, outputTokens: r.outputTokens, ok: true })
    return r.text
  }

  async function brandNow(): Promise<BrandConfig> {
    const chosen = (await store.getSetting('design_lead', 'direction'))?.value as unknown as DesignDirection | undefined
    return chosen && !o.brand.direction ? { ...o.brand, direction: chosen } : o.brand
  }

  async function review(input: DesignReviewInput, agentId = 'design_lead'): Promise<DesignReviewResult> {
    const brand = await brandNow()
    const texts = (input.texts ?? []).map(String)
    const ruleHits = designRuleHits(brand, [input.title, ...texts, input.content], { code: input.code })
    const hasBody = texts.length > 0 || !!input.content?.trim() || (input.image_urls?.length ?? 0) > 0 || !!input.code?.trim()
    if (!hasBody) throw new Error('沒有要審的東西（文字、規格、圖片網址或程式至少給一樣）')
    const body = [
      `審查類型：${input.kind ?? 'visual'}`, `名稱：${input.title}`, input.context ? `背景：${input.context.slice(0, 1500)}` : '',
      texts.length ? `要給客人看的字：\n${texts.map((t) => `- ${t.slice(0, 400)}`).join('\n')}` : '',
      input.content ? `規格／說明：\n${input.content.slice(0, 6000)}` : '',
      input.code ? `相關程式片段：\n${input.code.slice(0, 4000)}` : '',
      (input.image_urls ?? []).length ? `附圖：${(input.image_urls ?? []).slice(0, 4).join('、')}` : '',
      ruleHits.length ? `規則檢查已經抓到（一定要列進 issues）：\n${ruleHits.map((h) => `- ${h}`).join('\n')}` : '',
    ].filter(Boolean).join('\n\n')
    const raw = await ai(agentId, 'team:design:review', reviewSystem(brand), body)
    const j = raw ? parseJsonObject<{ verdict?: string; score?: number; issues?: DesignIssue[]; summary?: string }>(raw) : null
    const issues = (Array.isArray(j?.issues) ? j!.issues : []).filter((x) => x && x.problem).map((x) => ({ where: String(x.where ?? ''), problem: String(x.problem), fix: String(x.fix ?? '') })).slice(0, 12)
    for (const h of ruleHits) if (!issues.some((x) => x.problem.includes(h.slice(0, 6)))) issues.unshift({ where: '規則檢查', problem: h, fix: '照規則改掉' })
    const verdict: 'pass' | 'revise' = ruleHits.length || (j ? j.verdict !== 'pass' : false) ? 'revise' : 'pass'
    return {
      verdict, score: Math.max(1, Math.min(5, Math.round(Number(j?.score) || (verdict === 'pass' ? 4 : 2)))), issues,
      summary: String(j?.summary ?? (ruleHits.length ? '規則沒過，照規則改' : j ? '' : '只做了規則檢查（沒有接 AI）')).slice(0, 120), rule_hits: ruleHits, ai: !!j,
    }
  }

  core.registerAction<DesignReviewInput, DesignReviewResult>('design_review', { ownerType: null,
    run: (i, ctx) => review(i, ctx.agentId),
    summarize: (i) => `設計審查：${i.title}`.slice(0, 200),
  })

  core.registerAction<{ need?: string }, { directions: DesignDirection[] }>('propose_directions', { ownerType: null,
    run: async (i, ctx) => {
      const brand = await brandNow()
      const prev = o.previousDirections ?? []
      let feedback = ''
      for (let round = 0; round < 2; round++) {
        const raw = await ai(ctx.agentId, 'team:design:directions', directionsSystem(brand, prev), `${i.need ?? `「${brand.name}」要定設計方向`}${feedback ? `\n\n上一版沒過：${feedback}。照這些改。` : ''}`)
        if (!raw) throw new Error('要提設計方向但這個專案沒有接 AI（AiRunner）')
        const dirs = (parseJsonObject<{ directions?: DesignDirection[] }>(raw)?.directions ?? []).map((d) => ({
          name: String(d.name ?? '').slice(0, 40), fonts: String(d.fonts ?? ''), colors: String(d.colors ?? ''), layout: String(d.layout ?? ''),
          imagery: String(d.imagery ?? ''), summary: String(d.summary ?? '').slice(0, 200), ...(d as { homepage?: string }).homepage ? { homepage: String((d as { homepage?: string }).homepage).slice(0, 800) } : {},
        }))
        const problems = directionProblems(dirs, prev)
        if (problems.length) { feedback = problems.join('；'); continue }
        await store.setSetting('design_lead', 'directions', toJson(dirs), ctx.agentId, ctx.taskId)
        return { directions: dirs }
      }
      throw new Error(`設計方向兩次都沒過：${feedback}`)
    },
    summarize: () => '提出至少三個不同的設計方向給老闆選',
  })

  core.registerAction<{ need: string; title?: string }, Record<string, unknown>>('design_brief', { ownerType: null,
    run: async (i, ctx) => {
      const brand = await brandNow()
      const raw = await ai(ctx.agentId, 'team:design:brief', `你是「${brand.name}」的視覺設計師，把素材需求寫成可以直接照做的規格。\n${designRulesText(brand)}\n優先零成本：程式模板、品牌素材、商品原圖；要付費生圖的 needs_paid=true（會先送預算與老闆）。\n只回 JSON：{"title":"","assets":[{"name":"","size":"寬×高","layout":"","copy":[""],"colors":"","source":"","method":"template|brand|official_image|paid"}],"notes":[],"needs_paid":false,"paid_reason":""}`, i.need)
      if (!raw) throw new Error('沒有接 AI（AiRunner）')
      const j = parseJsonObject<Record<string, unknown>>(raw)
      if (!j) throw new Error('素材規格解析不了')
      const copy = ((j.assets as { copy?: string[] }[] | undefined) ?? []).flatMap((a) => a.copy ?? [])
      return { ...j, rule_hits: designRuleHits(brand, copy) }
    },
    summarize: (i) => `素材規格：${i.title ?? i.need}`.slice(0, 200),
  })

  core.registerAction<{ need: string; title?: string }, Record<string, unknown>>('write_ui_spec', { ownerType: null,
    run: async (i, ctx) => {
      const brand = await brandNow()
      const raw = await ai(ctx.agentId, 'team:design:spec', `你是「${brand.name}」的 UX 設計師，把需求寫成給工程師照做的介面規格（入口、線框、流程、各種狀態、手機／桌機、深色模式、文案、做完標準）。元件從 shadcn/ui 起步，電商從 Medusa Next.js 範本或 Next.js Commerce 起步。\n${designRulesText(brand)}\n只回 JSON：{"title":"","entry":"","wireframe":[{"area":"","content":""}],"flow":[],"states":[{"state":"","shows":""}],"devices":{"mobile":"","desktop":""},"dark_mode":"","copy":[],"done_when":[],"suggestions":[]}`, i.need)
      if (!raw) throw new Error('沒有接 AI（AiRunner）')
      const j = parseJsonObject<Record<string, unknown>>(raw)
      if (!j) throw new Error('介面規格解析不了')
      return { ...j, rule_hits: designRuleHits(brand, (j.copy as string[] | undefined) ?? []) }
    },
    summarize: (i) => `介面規格：${i.title ?? i.need}`.slice(0, 200),
  })

  core.registerAction<RenderInput & { title: string }, { asset_id: number; status: 'approved' | 'revise'; review: DesignReviewResult; redrawn: boolean }>('render_design', { ownerType: null,
    run: async (i, ctx) => {
      const brand = await brandNow()
      const draw = async (inp: RenderInput) => {
        const spec = normalizeRenderInput(brand, inp)
        const img = await render(spec, brand)
        const r = await review({ kind: 'visual', title: spec.title, texts: [spec.title, spec.subtitle, spec.kicker, spec.cta, spec.period, ...spec.body].filter(Boolean), content: `模板 ${spec.template}（${spec.w}×${spec.h}），配色 ${spec.style}` })
        return { spec, img, r }
      }
      let { spec, img, r } = await draw(i)
      let redrawn = false
      if (r.verdict === 'revise' && o.runner) {
        const raw = await ai(ctx.agentId, 'team:design:redraw', `你是「${brand.name}」的視覺設計師。照審查意見改圖上的字（一行一句、要短）。只回 JSON：{"title":"","subtitle":"","kicker":"","body":[],"cta":""}`, `原本：${JSON.stringify({ title: spec.title, subtitle: spec.subtitle, kicker: spec.kicker, body: spec.body, cta: spec.cta })}\n意見：${r.issues.map((x) => `${x.problem}→${x.fix}`).join('；')}`)
        const fix = raw ? parseJsonObject<RenderInput>(raw) : null
        if (fix?.title) {
          ;({ spec, img, r } = await draw({ ...i, ...fix }))
          redrawn = true
        }
      }
      const status = r.verdict === 'pass' ? 'approved' : 'revise'
      const id = await store.insertDesignAsset({
        kind: spec.template, brief: toJson({ ...spec, shortened: spec.shortened }) as Json, mime: img.mime, data: img.data, width: img.width, height: img.height,
        status, review: toJson({ ...r, redrawn }) as Json, task_id: ctx.taskId, created_by: ctx.agentId,
      })
      return { asset_id: id, status, review: r, redrawn }
    },
    summarize: (i) => `畫素材：${i.title}`.slice(0, 200),
  })

  /** 老闆選定設計方向（只有決定人；用講的選，畫面不放按鈕也行） */
  async function chooseDirection(name: string, by: string): Promise<{ ok: boolean; message: string; direction?: DesignDirection }> {
    if (!isDecider(core.project.deciders, by)) return { ok: false, message: '只有決定人可以選設計方向' }
    const dirs = ((await store.getSetting('design_lead', 'directions'))?.value as unknown as DesignDirection[] | undefined) ?? []
    const d = dirs.find((x) => x.name === name.trim())
    if (!d) return { ok: false, message: `沒有叫「${name}」的方向（現在提的有：${dirs.map((x) => x.name).join('、') || '還沒提'}）` }
    await store.setSetting('design_lead', 'direction', toJson(d), by)
    return { ok: true, message: `定案：${d.name}`, direction: d }
  }

  /** 要背景圖的交給本機生圖（訂閱，不花 API 錢）；完成由本機工人打 ai-local complete 回結果 */
  async function queueDesignImage(p: { prompt: string; width: number; height: number; assetId?: number; ref?: string }) {
    if (p.prompt.trim().length < 10) throw new Error('生圖提示太短')
    return store.insertLocalJob({ kind: 'design_image', ref: p.ref ?? null, input: { prompt: p.prompt.slice(0, 2000), width: p.width, height: p.height, asset_id: p.assetId ?? null } })
  }

  return { review, chooseDirection, queueDesignImage, brandNow }
}

export type DesignTeam = ReturnType<typeof registerDesignTeam>
