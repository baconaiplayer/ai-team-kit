/** 設計部給人看的字與給 AI 的提示（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type N = { name: string }

export const M = defineMessages({
  // ── 規則硬擋（rules.ts）──
  hitWord: { 'zh-TW': (v: { word: string; fix?: string }) => `出現「${v.word}」${v.fix ? `（${v.fix}）` : ''}`, en: (v: { word: string; fix?: string }) => `Contains "${v.word}"${v.fix ? ` (${v.fix})` : ''}` },
  hitCompetitor: { 'zh-TW': (v: N) => `出現同業名字「${v.name}」`, en: (v: N) => `Contains a competitor's name "${v.name}"` },
  hitEmoji: { 'zh-TW': '有 emoji（給客人看的字一個都不要）', en: 'Has emoji (none at all in customer-facing text)' },
  hitTech: { 'zh-TW': '出現路徑、欄位名或狀態碼這類技術字（連結要寫成有顯示文字的）', en: 'Contains technical words like paths, field names or status codes (links need readable text)' },
  hitMock: { 'zh-TW': '出現「示範資料／即將開放」這類假畫面註明', en: 'Contains placeholder notes like "demo data" or "coming soon"' },
  hitCover: { 'zh-TW': '商品圖用了 object-cover（一律 object-contain、不裁切）', en: 'Product images use object-cover (always object-contain, never crop)' },

  // ── 設計方向（rules.ts）──
  dirTooFew: { 'zh-TW': (v: { min: number; n: number }) => `至少要提 ${v.min} 個不同的設計方向（現在 ${v.n} 個）`, en: (v: { min: number; n: number }) => `Propose at least ${v.min} different design directions (now ${v.n})` },
  dirMissing: { 'zh-TW': (v: { name: string; what: string }) => `方向「${v.name}」沒寫${v.what}`, en: (v: { name: string; what: string }) => `Direction "${v.name}" is missing ${v.what}` },
  fieldFonts: { 'zh-TW': '字型', en: 'fonts' },
  fieldColors: { 'zh-TW': '色彩', en: 'colors' },
  fieldLayout: { 'zh-TW': '版面節奏', en: 'layout rhythm' },
  fieldImagery: { 'zh-TW': '圖片處理', en: 'imagery' },
  dirSimilar: { 'zh-TW': (v: { a: string; b: string }) => `方向「${v.a}」跟「${v.b}」太像，要明顯不同`, en: (v: { a: string; b: string }) => `Directions "${v.a}" and "${v.b}" are too similar; make them clearly different` },
  dirRepeat: { 'zh-TW': (v: { a: string; b: string }) => `方向「${v.a}」跟以前專案的「${v.b}」太像，不准重複`, en: (v: { a: string; b: string }) => `Direction "${v.a}" is too similar to "${v.b}" from a past project; no repeats` },
  problemSep: { 'zh-TW': '；', en: '; ' },
  listSep: { 'zh-TW': '、', en: ', ' },

  // ── 提示詞（rules.ts）──
  rulesText: {
    'zh-TW': (v: { name: string; core: string; forb: string; competitors: boolean; direction: string }) => `「${v.name}」的設計規則（違反就是 revise）：
- 共同規矩：${v.core}
- 字：給客人看的字要短，一句講一件事，不用 emoji，不寫客套開場結尾；不出現路徑、欄位名、狀態碼、內部代號；連結寫成有顯示文字的；不寫「示範資料」「即將開放」這類註明。
${v.forb ? `- 禁止的字：${v.forb}\n` : ''}${v.competitors ? '- 不准出現任何同業名字。\n' : ''}- 商品圖一律完整顯示（不裁切）；手機、桌機都要看；深色模式的顏色要有對應。
- 品牌：logo 不改比例、不加效果；配色照品牌設定。
${v.direction}- 原本沒有的東西不要自己加，要加先寫成建議。`,
    en: (v: { name: string; core: string; forb: string; competitors: boolean; direction: string }) => `Design rules for "${v.name}" (breaking any means revise):
- Shared rules: ${v.core}
- Text: customer-facing text is short, one idea per sentence, no emoji, no pleasantries at the start or end; no paths, field names, status codes or internal code names; links have readable text; no notes like "demo data" or "coming soon".
${v.forb ? `- Forbidden words: ${v.forb}\n` : ''}${v.competitors ? '- Never show any competitor names.\n' : ''}- Product images are always shown in full (never cropped); check both mobile and desktop; dark mode needs matching colors.
- Brand: keep the logo's proportions, add no effects; use the brand palette.
${v.direction}- Do not add things that were not there; write additions as suggestions first.
Write all text in English.`,
  },
  forbItem: { 'zh-TW': (v: { word: string; fix?: string }) => `「${v.word}」${v.fix ? `→${v.fix}` : ''}`, en: (v: { word: string; fix?: string }) => `"${v.word}"${v.fix ? ` -> ${v.fix}` : ''}` },
  directionLine: {
    'zh-TW': (v: { name: string; fonts: string; colors: string; layout: string; imagery: string }) => `- 這個專案定下的設計方向「${v.name}」：字型 ${v.fonts}；色彩 ${v.colors}；版面 ${v.layout}；圖片 ${v.imagery}。\n`,
    en: (v: { name: string; fonts: string; colors: string; layout: string; imagery: string }) => `- This project's chosen design direction "${v.name}": fonts ${v.fonts}; colors ${v.colors}; layout ${v.layout}; imagery ${v.imagery}.\n`,
  },
  refLine: { 'zh-TW': (v: { name: string; url: string; learn: string }) => `- ${v.name}（${v.url}）：學它${v.learn}`, en: (v: { name: string; url: string; learn: string }) => `- ${v.name} (${v.url}): learn its ${v.learn}` },
  reviewSystem: {
    'zh-TW': (v: { name: string; rules: string; refs: string }) => `你是「${v.name}」AI 團隊設計部的把關人。你收到一件要給客人看的設計產出，照規則審查，決定 pass 或 revise。
${v.rules}
比對標準：只跟這個專案自己挑的同行業參考站比${v.refs ? `：\n${v.refs}` : '（還沒挑參考站：先請 UX 設計師挑 3～5 個，這次只照規則審）'}。不拿其他專案或其他品牌當標準；看得出是 AI 常見套版、或像別的專案就 revise。
審查原則：只挑真的會影響客人觀感、可用性或違反規則的問題；每個問題給具體改法。圖片看不清楚就說看不清楚，不要猜。
只回 JSON：{"verdict":"pass|revise","score":1到5,"issues":[{"where":"哪裡","problem":"問題","fix":"具體改法"}],"summary":"一句話結論"}`,
    en: (v: { name: string; rules: string; refs: string }) => `You are the design gatekeeper of the "${v.name}" AI team. You receive one customer-facing design output; review it against the rules and decide pass or revise.
${v.rules}
Benchmark: compare only with the same-industry reference sites this project picked${v.refs ? `:\n${v.refs}` : ' (none picked yet: ask the UX designer to pick 3-5 first; this time review against the rules only)'}. Do not use other projects or brands as the standard; if it looks like a common AI template or like another project, revise.
Review principles: only flag problems that really affect how customers see it, usability, or that break the rules; give a concrete fix for each. If an image is unclear, say so; do not guess.
Answer in English. Reply with JSON only: {"verdict":"pass|revise","score":1-5,"issues":[{"where":"where","problem":"problem","fix":"concrete fix"}],"summary":"one-sentence conclusion"}`,
  },
  directionsSystem: {
    'zh-TW': (v: { name: string; min: number; prev: string }) => `你是「${v.name}」的設計主管。先用 frontend-design 的思路找主題（賣什麼、給誰、在什麼場合用），設計從這個行業本身的材質、用語、場景長出來，避開 AI 常見的套版（奶油底配襯線大字、黑底配螢光綠、每段淡入、01/02/03 編號）。
提出至少 ${v.min} 個明顯不同的方向（字型、色彩、版面節奏、圖片處理都要不同），每個附一段首頁示意描述。
${v.prev ? `不准跟以前專案的方向重複：${v.prev}` : ''}
只回 JSON：{"directions":[{"name":"方向名","fonts":"字型","colors":"色彩","layout":"版面節奏","imagery":"圖片處理","summary":"一句話","homepage":"首頁示意"}]}`,
    en: (v: { name: string; min: number; prev: string }) => `You are the design lead of "${v.name}". First find the theme the frontend-design way (what is sold, to whom, in what setting); grow the design from this industry's own materials, words and scenes, and avoid common AI templates (cream background with big serif type, black with neon green, fade-in on every section, 01/02/03 numbering).
Propose at least ${v.min} clearly different directions (fonts, colors, layout rhythm and imagery all different), each with a short description of the homepage.
${v.prev ? `Do not repeat directions from past projects: ${v.prev}` : ''}
Answer in English. Reply with JSON only: {"directions":[{"name":"direction name","fonts":"fonts","colors":"colors","layout":"layout rhythm","imagery":"imagery","summary":"one sentence","homepage":"homepage sketch"}]}`,
  },
  prevItem: { 'zh-TW': (v: { name: string; summary: string }) => `「${v.name}」（${v.summary}）`, en: (v: { name: string; summary: string }) => `"${v.name}" (${v.summary})` },

  // ── 版面（layout.ts）──
  noTitle: { 'zh-TW': '沒有標題', en: 'Missing title' },

  // ── 設計部（team.ts）──
  nothingToReview: { 'zh-TW': '沒有要審的東西（文字、規格、圖片網址或程式至少給一樣）', en: 'Nothing to review (give at least text, a spec, image URLs or code)' },
  rvKind: { 'zh-TW': (v: { kind: string }) => `審查類型：${v.kind}`, en: (v: { kind: string }) => `Review type: ${v.kind}` },
  rvTitle: { 'zh-TW': (v: { title: string }) => `名稱：${v.title}`, en: (v: { title: string }) => `Name: ${v.title}` },
  rvContext: { 'zh-TW': (v: { s: string }) => `背景：${v.s}`, en: (v: { s: string }) => `Context: ${v.s}` },
  rvTexts: { 'zh-TW': (v: { s: string }) => `要給客人看的字：\n${v.s}`, en: (v: { s: string }) => `Customer-facing text:\n${v.s}` },
  rvContent: { 'zh-TW': (v: { s: string }) => `規格／說明：\n${v.s}`, en: (v: { s: string }) => `Spec / notes:\n${v.s}` },
  rvCode: { 'zh-TW': (v: { s: string }) => `相關程式片段：\n${v.s}`, en: (v: { s: string }) => `Related code:\n${v.s}` },
  rvImages: { 'zh-TW': (v: { s: string }) => `附圖：${v.s}`, en: (v: { s: string }) => `Images: ${v.s}` },
  rvHits: { 'zh-TW': (v: { s: string }) => `規則檢查已經抓到（一定要列進 issues）：\n${v.s}`, en: (v: { s: string }) => `The rule check already found these (must be listed in issues):\n${v.s}` },
  ruleWhere: { 'zh-TW': '規則檢查', en: 'Rule check' },
  ruleFix: { 'zh-TW': '照規則改掉', en: 'Fix it per the rules' },
  sumRuleFail: { 'zh-TW': '規則沒過，照規則改', en: 'Rules failed: fix per the rules' },
  sumRuleOnly: { 'zh-TW': '只做了規則檢查（沒有接 AI）', en: 'Rule check only (no AI connected)' },
  sumReview: { 'zh-TW': (v: { title: string }) => `設計審查：${v.title}`, en: (v: { title: string }) => `Design review: ${v.title}` },
  needDirections: { 'zh-TW': (v: N) => `「${v.name}」要定設計方向`, en: (v: N) => `"${v.name}" needs a design direction` },
  lastFailed: { 'zh-TW': (v: { s: string }) => `\n\n上一版沒過：${v.s}。照這些改。`, en: (v: { s: string }) => `\n\nThe last version failed: ${v.s}. Fix these.` },
  noAiDirections: { 'zh-TW': '要提設計方向但這個專案沒有接 AI（AiRunner）', en: 'Proposing design directions needs AI, but this project has none connected (AiRunner)' },
  directionsFailed: { 'zh-TW': (v: { s: string }) => `設計方向兩次都沒過：${v.s}`, en: (v: { s: string }) => `Design directions failed twice: ${v.s}` },
  sumDirections: { 'zh-TW': '提出至少三個不同的設計方向給老闆選', en: 'Propose at least three different design directions for the owner to choose' },
  briefSystem: {
    'zh-TW': (v: { name: string; rules: string }) => `你是「${v.name}」的視覺設計師，把素材需求寫成可以直接照做的規格。\n${v.rules}\n優先零成本：程式模板、品牌素材、商品原圖；要付費生圖的 needs_paid=true（會先送預算與老闆）。\n只回 JSON：{"title":"","assets":[{"name":"","size":"寬×高","layout":"","copy":[""],"colors":"","source":"","method":"template|brand|official_image|paid"}],"notes":[],"needs_paid":false,"paid_reason":""}`,
    en: (v: { name: string; rules: string }) => `You are the visual designer of "${v.name}". Turn the asset request into a spec that can be followed as is.\n${v.rules}\nPrefer zero cost: code templates, brand assets, original product photos; if paid image generation is needed set needs_paid=true (it goes to budget and the owner first).\nAnswer in English. Reply with JSON only: {"title":"","assets":[{"name":"","size":"width×height","layout":"","copy":[""],"colors":"","source":"","method":"template|brand|official_image|paid"}],"notes":[],"needs_paid":false,"paid_reason":""}`,
  },
  noAi: { 'zh-TW': '沒有接 AI（AiRunner）', en: 'No AI connected (AiRunner)' },
  briefParse: { 'zh-TW': '素材規格解析不了', en: 'Could not parse the asset spec' },
  sumBrief: { 'zh-TW': (v: { s: string }) => `素材規格：${v.s}`, en: (v: { s: string }) => `Asset spec: ${v.s}` },
  specSystem: {
    'zh-TW': (v: { name: string; rules: string }) => `你是「${v.name}」的 UX 設計師，把需求寫成給工程師照做的介面規格（入口、線框、流程、各種狀態、手機／桌機、深色模式、文案、做完標準）。元件從 shadcn/ui 起步，電商從 Medusa Next.js 範本或 Next.js Commerce 起步。\n${v.rules}\n只回 JSON：{"title":"","entry":"","wireframe":[{"area":"","content":""}],"flow":[],"states":[{"state":"","shows":""}],"devices":{"mobile":"","desktop":""},"dark_mode":"","copy":[],"done_when":[],"suggestions":[]}`,
    en: (v: { name: string; rules: string }) => `You are the UX designer of "${v.name}". Turn the request into a UI spec engineers can build from (entry point, wireframe, flow, every state, mobile / desktop, dark mode, copy, done criteria). Start components from shadcn/ui; for e-commerce start from the Medusa Next.js starter or Next.js Commerce.\n${v.rules}\nAnswer in English. Reply with JSON only: {"title":"","entry":"","wireframe":[{"area":"","content":""}],"flow":[],"states":[{"state":"","shows":""}],"devices":{"mobile":"","desktop":""},"dark_mode":"","copy":[],"done_when":[],"suggestions":[]}`,
  },
  specParse: { 'zh-TW': '介面規格解析不了', en: 'Could not parse the UI spec' },
  sumSpec: { 'zh-TW': (v: { s: string }) => `介面規格：${v.s}`, en: (v: { s: string }) => `UI spec: ${v.s}` },
  renderContent: { 'zh-TW': (v: { template: string; w: number; h: number; style: string }) => `模板 ${v.template}（${v.w}×${v.h}），配色 ${v.style}`, en: (v: { template: string; w: number; h: number; style: string }) => `Template ${v.template} (${v.w}×${v.h}), palette ${v.style}` },
  redrawSystem: {
    'zh-TW': (v: N) => `你是「${v.name}」的視覺設計師。照審查意見改圖上的字（一行一句、要短）。只回 JSON：{"title":"","subtitle":"","kicker":"","body":[],"cta":""}`,
    en: (v: N) => `You are the visual designer of "${v.name}". Rewrite the text on the image per the review notes (one short sentence per line). Answer in English. Reply with JSON only: {"title":"","subtitle":"","kicker":"","body":[],"cta":""}`,
  },
  redrawUser: { 'zh-TW': (v: { orig: string; notes: string }) => `原本：${v.orig}\n意見：${v.notes}`, en: (v: { orig: string; notes: string }) => `Original: ${v.orig}\nNotes: ${v.notes}` },
  sumRender: { 'zh-TW': (v: { title: string }) => `畫素材：${v.title}`, en: (v: { title: string }) => `Draw asset: ${v.title}` },
  onlyDecider: { 'zh-TW': '只有決定人可以選設計方向', en: 'Only a decider can choose the design direction' },
  noSuchDirection: { 'zh-TW': (v: { name: string; list: string }) => `沒有叫「${v.name}」的方向（現在提的有：${v.list || '還沒提'}）`, en: (v: { name: string; list: string }) => `No direction named "${v.name}" (current ones: ${v.list || 'none yet'})` },
  chosen: { 'zh-TW': (v: N) => `定案：${v.name}`, en: (v: N) => `Chosen: ${v.name}` },
  promptTooShort: { 'zh-TW': '生圖提示太短', en: 'Image prompt is too short' },
})
