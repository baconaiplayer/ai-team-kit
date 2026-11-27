/**
 * `npx ai-team-kit init`：在一個資料夾裝好 AI 團隊（取代 bin/create.sh＋join.sh；純 Node，Mac／Windows／Linux 都能跑）。
 *
 *   空資料夾 → 開新專案（本機 git：main／dev，停在 dev，第一個 commit）
 *   已有東西 → 加進去（只新增、不覆蓋任何已有的檔；不 commit，讓人先看過）
 *
 * 只在這個資料夾與 ~/.ai-team-kit/<代號>/ 建檔：不載入排程、不推、不連外、不花錢。下一步（接資料庫、聊天軟體、裝排程）印成清單，
 * 由人（或替人操作的 AI 助理）照著做、要老闆說才做。
 *
 * 給 AI 助理用：所有問題都能用參數一次給完（--yes 不問），--json 回機器看得懂的結果。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { detectPlatform, scheduleFiles, writeSchedule } from './schedule'

const KIT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const kitPkg = () => JSON.parse(readFileSync(join(KIT_ROOT, 'package.json'), 'utf8')) as { name: string; version: string }

// ─────────────────────────────── 行業包 ───────────────────────────────

/** 每個行業包開哪些員工（id）。技術長每一包都有：員工缺工具都找他補 */
export const PACKS: Record<string, { label: string; roles: string[] }> = {
  general: { label: '一般（最小班底）', roles: ['coo', 'assistant', 'pm', 'ops_pm', 'cto', 'auditor', 'budget', 'compliance'] },
  software: { label: '軟體／網站', roles: ['coo', 'assistant', 'auditor', 'pm', 'dev_pm', 'ops_pm', 'cto', 'dev_web', 'dev_api', 'qa_web', 'qa_ops', 'sre', 'security', 'compliance', 'budget', 'design_lead', 'ux_designer', 'visual_designer'] },
  ecommerce: { label: '電商／網路商店', roles: ['coo', 'assistant', 'pm', 'ops_pm', 'cto', 'auditor', 'budget', 'compliance', 'cs', 'crm', 'ads', 'social', 'editor', 'seo', 'design_lead', 'visual_designer'] },
  content: { label: '內容／自媒體', roles: ['coo', 'assistant', 'pm', 'ops_pm', 'cto', 'auditor', 'budget', 'compliance', 'editor', 'social', 'video', 'seo', 'growth', 'visual_designer'] },
  services: { label: '服務業（餐飲、顧問、工作室…）', roles: ['coo', 'assistant', 'pm', 'ops_pm', 'cto', 'auditor', 'budget', 'compliance', 'cs', 'crm', 'social'] },
}

export const NOTIFY_CHANNELS = ['telegram', 'line', 'slack', 'email', 'webhook', 'none'] as const
export const AI_CHOICES = ['auto', 'claude-cli', 'anthropic', 'openai', 'gemini', 'openrouter', 'ollama'] as const

export interface InitOptions {
  dir: string
  name: string
  key?: string
  purpose?: string
  deciders: string[]
  pack: string
  notify: string[]
  ai: string[]
  /** 不給＝試用（先不接資料庫）；postgres 連線字串＝寫進設定檔 */
  databaseUrl?: string
  /** 模組怎麼引用（預設：從 git 下載的版本；本機開發用 file:） */
  kitSpec?: string
  stateDir?: string
  timezone?: string
  dry?: boolean
}

export interface InitResult {
  ok: true
  mode: 'new' | 'join'
  dir: string
  key: string
  pack: string
  roles: string[]
  created: string[]
  skipped: string[]
  envFile: string
  schedule: { platform: string; dir: string }
  next: string[]
}

const KEY_RE = /^[a-z][a-z0-9-]{1,38}$/
const DECIDER_RE = /^[A-Za-z0-9_.@-]{1,64}$/

/** 名稱、用途：任何語言都行，但不能有控制字元（換行）或範本記號 */
export function checkText(label: string, v: string, max: number): string {
  const t = v.trim()
  if (!t) throw new Error(`${label}不能空白`)
  if (/[\u0000-\u001f\u007f]/.test(t)) throw new Error(`${label}不能有換行或控制字元`)
  if (/\{\{|\}\}/.test(t)) throw new Error(`${label}不能有 {{ 或 }}`)
  if (t.length > max) throw new Error(`${label}最多 ${max} 字`)
  return t
}

/** 從名稱或資料夾名猜代號（小寫英數與連字號） */
export function slugKey(...candidates: string[]): string | null {
  for (const c of candidates) {
    const s = c.normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[0-9-]+/, '').slice(0, 39)
    if (KEY_RE.test(s)) return s
  }
  return null
}

// ─────────────────────────────── 換變數（照檔案種類跳脫） ───────────────────────────────

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function fillTemplate(file: string, text: string, v: Record<string, string>, deciders: string[]): string {
  const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
  let s = text
  if (ext === '.ts' || ext === '.mts' || ext === '.js' || ext === '.mjs') {
    // 字串裡的換成 JSON 字串（引號、反斜線都安全）；註解裡的拿掉 */ 免得把註解關掉
    s = s.replace(/'\{\{([A-Z_]+)\}\}'/g, (m, k: string) => (k in v ? JSON.stringify(v[k]) : m))
    s = s.replace(/\{\{DECIDERS\}\}/g, deciders.map((d) => JSON.stringify(d)).join(', '))
    s = s.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => (k in v ? v[k].replace(/\*\//g, '* /') : m))
  } else if (ext === '.html' || ext === '.htm') {
    s = s.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => (k in v ? html(v[k]) : k === 'DECIDERS' ? html(deciders.join(', ')) : m))
  } else if (ext === '.json') {
    s = s.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => (k in v ? JSON.stringify(v[k]).slice(1, -1) : m))
  } else {
    s = s.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => (k in v ? v[k] : k === 'DECIDERS' ? deciders.join(', ') : m))
  }
  return s
}

// ─────────────────────────────── 主程式 ───────────────────────────────

function walk(dir: string, base = dir, out: string[] = []): string[] {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name)
    if (f.isDirectory()) walk(p, base, out)
    else out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out
}

function defaultKitSpec(): string {
  const root = KIT_ROOT
  // 在模組自己的 git 目錄裡跑（開發中）→ file:；從 npx／node_modules 跑 → GitHub 上同一版
  if (existsSync(join(root, '.git')) && !root.split(/[\\/]/).includes('node_modules')) return `file:${root}`
  return `github:baconaiplayer/ai-team-kit#v${kitPkg().version}`
}

export function initProject(o: InitOptions): InitResult {
  const dir = resolve(o.dir)
  const name = checkText('名稱', o.name, 80)
  const purpose = checkText('用途', o.purpose || name, 200)
  const key = o.key ?? slugKey(name, basename(dir))
  if (!key || !KEY_RE.test(key)) throw new Error(`代號要小寫英數與連字號、英文字開頭（2～39 字）：${o.key ?? '（猜不出來，用 --key 給）'}`)
  const deciders = [...new Set(o.deciders.map((d) => d.trim()).filter(Boolean))]
  if (!deciders.length) throw new Error('至少要一位決定人（老闆的帳號）')
  for (const d of deciders) if (!DECIDER_RE.test(d)) throw new Error(`決定人帳號只能英數與 _ . @ -：${d}`)
  const pack = PACKS[o.pack]
  if (!pack) throw new Error(`行業包只能 ${Object.keys(PACKS).join('／')}`)
  for (const n of o.notify) if (!(NOTIFY_CHANNELS as readonly string[]).includes(n)) throw new Error(`通知只能 ${NOTIFY_CHANNELS.join('／')}`)
  for (const a of o.ai) if (!(AI_CHOICES as readonly string[]).includes(a)) throw new Error(`AI 只能 ${AI_CHOICES.join('／')}`)
  if (o.databaseUrl && !/^postgres(ql)?:\/\//.test(o.databaseUrl)) throw new Error('資料庫要是 postgres:// 連線字串')

  const pkg = kitPkg()
  const schema = `${key.replace(/-/g, '_')}_aiteam`
  const stateDir = resolve(o.stateDir ?? join(homedir(), '.ai-team-kit'), key)
  const envFile = join(stateDir, 'env')
  const fresh = !existsSync(dir) || readdirSync(dir).filter((f) => f !== '.DS_Store').length === 0
  const vars = { KEY: key, NAME: name, SCHEMA: schema, KIT_VERSION: pkg.version, ONE_LINE: purpose }
  const created: string[] = []
  const skipped: string[] = []
  const put = (rel: string, content: string | Buffer, mode?: number) => {
    const p = join(dir, rel)
    if (existsSync(p)) { skipped.push(rel); return }
    created.push(rel)
    if (o.dry) return
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
    if (mode) chmodSync(p, mode)
  }

  // 範本：員工只放行業包裡的；選用角色開了就是開（enabledByDefault: true）
  const tpl = join(KIT_ROOT, 'templates')
  const roleSet = new Set(pack.roles)
  const roleFile = (id: string) => (existsSync(join(tpl, 'agents', `${id}.ts`)) ? join(tpl, 'agents', `${id}.ts`) : join(tpl, 'agents', 'optional', `${id}.ts`))
  for (const id of pack.roles) if (!existsSync(roleFile(id))) throw new Error(`行業包用到沒有的員工：${id}`)
  for (const rel of walk(tpl)) {
    if (rel === 'README.md') continue
    if (rel.startsWith('agents/') && rel !== 'agents/_common.ts') continue // 員工另外處理
    const m = rel.match(/^\.claude\/agents\/\{\{KEY\}\}-(.+)\.md$/)
    if (m && !roleSet.has(m[1].replace(/-/g, '_'))) continue
    let out = rel.replace(/\{\{KEY\}\}/g, key)
    if (out === 'docs/spec/prd.html') out = `docs/spec/${key}-prd.html`
    const text = readFileSync(join(tpl, rel), 'utf8')
    put(out, fillTemplate(out, text, vars, deciders))
  }
  for (const id of pack.roles) {
    const t = readFileSync(roleFile(id), 'utf8').replace(/from '\.\.\/_common'/g, "from './_common'").replace(/enabledByDefault: false/, 'enabledByDefault: true')
    put(`agents/${id}.ts`, fillTemplate(`agents/${id}.ts`, t, vars, deciders))
  }
  put('agents/index.ts', `/** ${name} 的 AI 團隊（行業包：${pack.label}）。要加人：從模組的 templates/agents/optional 複製一支進來、加進這裡，再跑 npm run agents:sync */\n${pack.roles.map((id) => `import ${id} from './${id}'`).join('\n')}\n\nexport const roles = [${pack.roles.join(', ')}]\n`)
  for (const f of readdirSync(join(KIT_ROOT, 'decisions')).filter((f) => f.endsWith('.md') && f !== 'README.md')) put(`decisions/${f}`, readFileSync(join(KIT_ROOT, 'decisions', f)))

  // package.json：沒有就建；有就只加模組與缺的指令（不改已有的）
  const kitSpec = o.kitSpec ?? defaultKitSpec()
  const pkgPath = join(dir, 'package.json')
  const scripts: Record<string, string> = { test: 'vitest run --passWithNoTests', ci: 'tsc --noEmit && vitest run --passWithNoTests', 'agents:sync': 'ai-team-kit agents-sync', migrate: 'ai-team-kit migrate', doctor: 'ai-team-kit doctor' }
  if (existsSync(pkgPath)) {
    const j = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, Record<string, string>>
    j.dependencies = { ...(j.dependencies ?? {}) }
    if (!j.dependencies[pkg.name]) j.dependencies[pkg.name] = kitSpec
    j.scripts = { ...scripts, ...(j.scripts ?? {}) }
    if (!o.dry) writeFileSync(pkgPath, `${JSON.stringify(j, null, 2)}\n`)
    created.push('package.json（加了模組）')
  } else {
    put('package.json', `${JSON.stringify({ name: key, private: true, type: 'module', scripts, dependencies: { [pkg.name]: kitSpec }, devDependencies: { typescript: '5.9.3', vitest: '4.1.10', '@types/node': '20.19.30' } }, null, 2)}\n`)
  }
  // npm 10 解 vitest 4 的選用 peer 會當掉（edgesOut null），跟模組一樣用 legacy-peer-deps
  put('.npmrc', 'legacy-peer-deps=true\n')
  put('tsconfig.json', `${JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, skipLibCheck: true, esModuleInterop: true, types: ['node'], paths: { '@/*': ['./*'] } }, include: ['**/*.ts'], exclude: ['node_modules', 'api'] }, null, 2)}\n`)
  const ignore = ['node_modules/', '.env*', '.ai-team-kit/', 'worker/schedule/']
  const gi = join(dir, '.gitignore')
  const have = existsSync(gi) ? readFileSync(gi, 'utf8') : ''
  const add = ignore.filter((l) => !have.split(/\r?\n/).includes(l))
  if (add.length && !o.dry) { mkdirSync(dir, { recursive: true }); writeFileSync(gi, `${have}${have && !have.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`) }

  // 設定檔（金鑰，不進 repo）
  if (!existsSync(envFile) && !o.dry) {
    mkdirSync(stateDir, { recursive: true })
    const lines = [
      `# ${name} 的本機設定（不進 repo，權限只有自己）。`,
      o.databaseUrl ? `AITEAM_DATABASE_URL=${o.databaseUrl}` : '# AITEAM_DATABASE_URL=   ← 接資料庫時填 Postgres 連線字串（本機 Docker、Supabase、雲端 Postgres 都行）',
      `KIT_DEV_REPO=${dir}`, `KIT_RELEASE_REPO=${dir}`, `KIT_PRD_PATH=docs/spec/${key}-prd.html`,
      'KIT_API_BASE=http://127.0.0.1:3000', `KIT_CRON_SECRET=${randomBytes(24).toString('hex')}`,
      `KIT_CLAUDE_AGENT=${key}-cto`, `KIT_BACKUP_DIR=${join(stateDir, 'backups')}`,
      ...(o.timezone ? [`TZ=${o.timezone}`] : []),
      ...o.notify.flatMap((n) => ({ telegram: ['# TELEGRAM_BOT_TOKEN=', '# TELEGRAM_CHAT_ID=', `# TELEGRAM_WEBHOOK_SECRET=${randomBytes(16).toString('hex')}`], line: ['# LINE_CHANNEL_TOKEN=', '# LINE_CHANNEL_SECRET=', '# LINE_TO='], slack: ['# SLACK_WEBHOOK_URL=', '# SLACK_SIGNING_SECRET=', '# SLACK_BOT_TOKEN='], email: ['# 寄信：照 aiteam.config.ts 的 notify 接你的寄信服務'], webhook: ['# NOTIFY_WEBHOOK_URL='], none: [] })[n] ?? []),
      ...o.ai.flatMap((a) => ({ auto: ['# AI：自己找（登入的 CLI、本機 Ollama／LM Studio、下面填的任何一家 API 金鑰）；npx ai-team-kit ai detect 看結果'], 'claude-cli': ['# CLAUDE_BIN=claude'], anthropic: ['# ANTHROPIC_API_KEY='], openai: ['# OPENAI_API_KEY='], gemini: ['# GEMINI_API_KEY='], openrouter: ['# OPENROUTER_API_KEY='], ollama: ['OLLAMA_BASE_URL=http://localhost:11434/v1'] })[a] ?? []),
    ]
    writeFileSync(envFile, `${lines.join('\n')}\n`)
    if (process.platform !== 'win32') chmodSync(envFile, 0o600)
  }

  // 背景排程（只產檔）
  const platform = detectPlatform()
  const schedDir = join(dir, 'worker', 'schedule', platform)
  const sched = scheduleFiles({ platform, key, node: process.execPath, kitBin: join(dir, 'node_modules', ...pkg.name.split('/'), 'bin', 'ai-team-kit.mjs'), envFile })
  if (!o.dry) writeSchedule(schedDir, sched)

  // git：新專案才 init＋commit；已有的專案不 commit（讓人先看）
  const mode = fresh ? 'new' : 'join'
  if (!o.dry && fresh && !existsSync(join(dir, '.git'))) {
    const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' })
    g('init', '-q', '-b', 'main')
    g('add', '-A')
    g('-c', 'user.name=ai-team-kit', '-c', 'user.email=ai-team-kit@localhost', 'commit', '-q', '-m', `開專案：${name}（ai-team-kit ${pkg.version}，${pack.label}）`)
    g('checkout', '-q', '-b', 'dev')
  }

  // 辦公室樓層：有 office-hub 才登記；沒開就記待辦（之後 --flush）
  if (!o.dry) {
    spawnSync(process.execPath, [join(KIT_ROOT, 'bin', 'hub-register.mjs'), key, name, '--deciders', deciders.join(','), '--secret-file', envFile], { stdio: 'ignore', env: { ...process.env, KIT_STATE_DIR: dirname(stateDir) } })
  }

  const next = [
    `cd ${dir} && npm install`,
    o.databaseUrl ? 'npx ai-team-kit migrate && npx ai-team-kit agents-sync && npx ai-team-kit doctor' : `接資料庫：在 ${envFile} 填 AITEAM_DATABASE_URL（沒有的話：docker run -d --name aiteam-${key}-db -e POSTGRES_PASSWORD=<自己設> -p 5432:5432 postgres:16），再跑 npx ai-team-kit migrate && npx ai-team-kit agents-sync && npx ai-team-kit doctor`,
    `AI：會自己找這台電腦能用的（npx ai-team-kit ai detect 看找到什麼）；要用付費 API 就把金鑰填在 ${envFile}；想固定模型看 ai/models.ts`,
    ...(o.notify.filter((n) => n !== 'none').length ? [`通知與在聊天軟體決定待確認（${o.notify.join('、')}）：照專案裡的 api/chat-webhook.route.ts 接好（複製成 app/api/chat/[channel]/route.ts），金鑰填在 ${envFile}`] : []),
    `背景排程（要老闆說才裝）：照 ${join(schedDir, 'INSTALL.txt')}`,
  ]
  return { ok: true, mode, dir, key, pack: o.pack, roles: pack.roles, created, skipped, envFile, schedule: { platform, dir: schedDir }, next }
}

// ─────────────────────────────── 指令列 ───────────────────────────────

const flagOf = (args: string[], n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
const listOf = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean)

/** ai-team-kit init [資料夾] --name … [--key …] [--purpose …] [--deciders a,b] [--pack …] [--notify …] [--ai …] [--db <postgres://…>] [--yes] [--json] [--dry] */
export async function initCommand(args: string[], cwd: string, out: (s: string) => void, interactive = !!process.stdin.isTTY): Promise<number> {
  const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && !['--yes', '--json', '--dry'].includes(args[i - 1])))
  const dir = resolve(cwd, positional[0] ?? '.')
  let name = flagOf(args, 'name')
  let deciders = listOf(flagOf(args, 'deciders'))
  let pack = flagOf(args, 'pack')
  let notify = listOf(flagOf(args, 'notify'))
  let ai = listOf(flagOf(args, 'ai'))
  const ask = interactive && !args.includes('--yes')
  if (ask) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      if (!name) name = (await rl.question('專案或店名：')).trim()
      if (!deciders.length) deciders = listOf(await rl.question('老闆（決定人）的帳號，逗號分隔（例 boss）：'))
      if (!pack) pack = (await rl.question(`行業（${Object.entries(PACKS).map(([k, v]) => `${k}＝${v.label}`).join('、')}）[general]：`)).trim() || 'general'
      if (!notify.length) notify = listOf((await rl.question(`通知用哪個（${NOTIFY_CHANNELS.join('、')}，可多選）[telegram]：`)) || 'telegram')
      if (!ai.length) ai = listOf((await rl.question(`AI 用哪家（auto＝自己找這台電腦有什麼，或 ${AI_CHOICES.slice(1).join('、')}）[auto]：`)) || 'auto')
    } finally {
      rl.close()
    }
  }
  if (!name) throw new Error('要給 --name（專案或店名）')
  const r = initProject({
    dir, name, key: flagOf(args, 'key'), purpose: flagOf(args, 'purpose'), deciders: deciders.length ? deciders : ['owner'], pack: pack ?? 'general',
    notify: notify.length ? notify : ['none'], ai: ai.length ? ai : ['auto'], databaseUrl: flagOf(args, 'db'), kitSpec: flagOf(args, 'kit-spec') ?? process.env.KIT_SPEC,
    stateDir: flagOf(args, 'state-dir') ?? process.env.KIT_STATE_DIR, timezone: flagOf(args, 'timezone'), dry: args.includes('--dry'),
  })
  // 看這台電腦有什麼 AI（只問本機與看金鑰在不在，不連外）
  let found: { summary: string; sources: { id: string; kind: string; label: string }[]; codingAgent: unknown } | null = null
  try {
    const { detectAi } = await import('../models/detect')
    const { findBin } = await import('../worker/common')
    const d = await detectAi({ env: process.env, findBin: (n) => findBin(n, process.env, process.env[`${n.toUpperCase()}_BIN`]), offline: true })
    found = { summary: d.summary, sources: d.sources.map((x) => ({ id: x.id, kind: x.kind, label: x.label })), codingAgent: d.codingAgent }
  } catch { found = null }
  if (args.includes('--json')) { out(JSON.stringify({ ...r, ai: found }, null, 2)); return 0 }
  out(`${r.mode === 'new' ? '開好新專案' : '加進已有的專案'}：${r.dir}（代號 ${r.key}，${PACKS[r.pack].label}，${r.roles.length} 位員工）${args.includes('--dry') ? '【乾跑，什麼都沒建】' : ''}`)
  out(`新增 ${r.created.length} 個檔${r.skipped.length ? `；已經有的 ${r.skipped.length} 個沒動` : ''}；設定檔（金鑰）在 ${r.envFile}，不進 repo`)
  if (found) out(`AI：${found.summary}`)
  out('接下來：')
  r.next.forEach((l, i) => out(`  ${i + 1}. ${l}`))
  return 0
}

