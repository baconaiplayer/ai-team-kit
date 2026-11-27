/**
 * `npx ai-team-kit start`：一個指令讓 AI 團隊在這台電腦上開始上班（新手用；全部在本機）。
 *
 *   - 資料庫：有 AITEAM_DATABASE_URL 用它；沒有就用內建的 PGlite（~/.ai-team-kit/<代號>/db），不用 Docker
 *   - AI：自己找這台電腦能用的（登入的 CLI、本機模型、設定檔裡的 API 金鑰）
 *   - 排班：每分鐘跑收件匣與會議；每天早上 PM 開每日任務、職責巡查；出事寫通報並傳到 Telegram
 *   - Telegram：主動去拿訊息（不需要對外網址）。老闆回「同意／駁回」就決定待確認；其他話交給團隊處理，做完回覆
 *   - 本機網頁儀表板：待確認、團隊、最近做的事、AI 用量
 *   - 本機開發工人（--with-dev）：技術長在這台電腦寫程式（沙箱裡、絕不推）
 *
 * 設定都在 ~/.ai-team-kit/<代號>/env（init 建好的）：TELEGRAM_BOT_TOKEN、KIT_CRON_SECRET、（選填）AITEAM_DATABASE_URL、各家 API 金鑰。
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createAgentCore, type AgentCore } from '../agentCore/core'
import { agentsSync, loadRolesFromDir } from '../agentCore/agentsSync'
import type { NotifyMeta } from '../agentCore/types'
import { createOwnerAlerts, coreAlertSources } from '../alerts'
import { createChatApprovals } from '../chat'
import { coreDutyJobs, createDutyWatch } from '../duty'
import { defineMessages, tr } from '../i18n'
import { createAiGuard } from '../inbox/aiGuard'
import { registerInboxActions } from '../inbox/actions'
import { createInbox } from '../inbox/inbox'
import { createMeetingRooms } from '../meeting/rooms'
import { createOutputChecker } from '../memory/checkOutput'
import { loadDecisions } from '../memory/decisions'
import { createTeamMemory } from '../memory/memory'
import { autoModelRouter } from '../models/detect'
import { isDecider } from '../owner'
import { createCadence } from '../pm/plans'
import { registerPmTeam } from '../pm/team'
import type { ResolvedProject } from '../project'
import { applyMigrations } from '../store/migrate'
import { PgStore } from '../store/pg'
import { openLocalStore } from '../store/pglite'
import type { Store } from '../store/types'
import { findBin, loadConfig, parseEnvFile, type Env } from '../worker/common'
import { runDevOnce } from '../worker/dev'
import { startDashboard } from './dashboard'
import { runDoctor, doctorText } from '../cli/doctor'
import { appliedMigrations } from '../store/migrate'
import { aiDetectText } from '../cli/aiDetect'
import { removeServerInfo, serverInfoFile, writeServerInfo } from './control'
import { randomBytes } from 'node:crypto'
import { telegramApi, telegramPoller, type TelegramApi } from './telegram'

const M = defineMessages({
  started: { 'zh-TW': (v: { name: string; n: number }) => `AI 團隊「${v.name}」上班了（${v.n} 位員工）`, en: (v: { name: string; n: number }) => `AI team "${v.name}" is at work (${v.n} staff)` },
  db: { 'zh-TW': (v: { where: string }) => `資料庫：${v.where}`, en: (v: { where: string }) => `Database: ${v.where}` },
  dbLocal: { 'zh-TW': '內建（這台電腦）', en: 'built-in (this computer)' },
  dbUrl: { 'zh-TW': '你設定的 Postgres', en: 'your Postgres' },
  ai: { 'zh-TW': (v: { s: string }) => `AI：${v.s}`, en: (v: { s: string }) => `AI: ${v.s}` },
  noAi: { 'zh-TW': '沒找到（規則型的工作照做；裝 Ollama 或登入 claude／codex 後重開就會接上）', en: 'none found (rule-based work still runs; install Ollama or log in to claude/codex and restart)' },
  dash: { 'zh-TW': (v: { url: string }) => `儀表板（只有這台電腦打得開）：${v.url}`, en: (v: { url: string }) => `Dashboard (this computer only): ${v.url}` },
  tgOn: { 'zh-TW': (v: { bot: string }) => `Telegram：@${v.bot} 已連上`, en: (v: { bot: string }) => `Telegram: @${v.bot} connected` },
  tgOff: { 'zh-TW': 'Telegram：還沒設定（npx ai-team-kit telegram setup）', en: 'Telegram: not set up yet (npx ai-team-kit telegram setup)' },
  tgBind: { 'zh-TW': (v: { code: string; bot: string; who: string }) => `第一次用：在 Telegram 對 @${v.bot} 傳「/bind ${v.code}」，之後那個帳號回「同意」就算 ${v.who} 的決定（10 分鐘內有效）`, en: (v: { code: string; bot: string; who: string }) => `First time: send "/bind ${v.code}" to @${v.bot} on Telegram; after that, "approve" from that account counts as ${v.who}'s decision (valid 10 minutes)` },
  stop: { 'zh-TW': '按 Ctrl+C 下班', en: 'Press Ctrl+C to stop' },
  gotIt: { 'zh-TW': (v: { who: string }) => `收到，交給${v.who}處理，做好跟你說。`, en: (v: { who: string }) => `Got it — ${v.who} is on it. I'll message you when it's done.` },
  chatDone: { 'zh-TW': (v: { who: string; text: string }) => `【${v.who}】${v.text}`, en: (v: { who: string; text: string }) => `[${v.who}] ${v.text}` },
  chatFailed: { 'zh-TW': (v: { who: string; text: string }) => `【${v.who}】這件沒做成：${v.text}`, en: (v: { who: string; text: string }) => `[${v.who}] Couldn't finish this: ${v.text}` },
  alert: { 'zh-TW': (v: { title: string; body: string }) => `【通報】${v.title}${v.body ? `\n${v.body}` : ''}`, en: (v: { title: string; body: string }) => `[Alert] ${v.title}${v.body ? `\n${v.body}` : ''}` },
  tickErr: { 'zh-TW': (v: { e: string }) => `這輪出錯（下一輪再試）：${v.e}`, en: (v: { e: string }) => `This round failed (will retry): ${v.e}` },
})

export interface StartOptions {
  cwd: string
  env?: Env
  log?: (s: string) => void
  /** 儀表板埠（預設 4317；0＝隨便挑一個空的） */
  port?: number
  /** 只跑一輪就停（測試、排程用） */
  once?: boolean
  /** 本機開發工人也一起跑 */
  withDev?: boolean
  /** 測試用：換 fetch（Telegram） */
  fetch?: typeof fetch
  tickMs?: number
}

async function loadProject(dir: string): Promise<ResolvedProject> {
  const mod = (await import(pathToFileURL(join(dir, 'aiteam.config.ts')).href)) as { default: ResolvedProject }
  if (!mod.default?.key) throw new Error('aiteam.config.ts 沒有 export default defineProject(...)')
  return mod.default
}

const OWNER_CHAT = 'owner_chat'

export async function startTeam(o: StartOptions) {
  const log = o.log ?? ((s: string) => process.stdout.write(`${s}\n`))
  const baseProject = await loadProject(o.cwd)
  const t = tr(M, baseProject.locale)
  const stateDir = join((o.env ?? process.env).KIT_STATE_DIR || join(homedir(), '.ai-team-kit'), baseProject.key)
  const envFile = o.env?.KIT_ENV_FILE ?? join(stateDir, 'env')
  const env: Env = existsSync(envFile) ? { ...parseEnvFile(readFileSync(envFile, 'utf8')), ...(o.env ?? process.env) } : loadConfig(o.env ?? process.env, 'KIT_ENV_FILE')
  const roles = await loadRolesFromDir(join(o.cwd, 'agents'))
  const owner = baseProject.deciders[0]

  // ── 資料庫 ──
  let store: Store
  let closeStore: () => Promise<void>
  if (env.AITEAM_DATABASE_URL) {
    const pgStore = new PgStore({ connectionString: env.AITEAM_DATABASE_URL, schema: baseProject.schema })
    const c = await pgStore.pool.connect()
    try { await applyMigrations({ client: c, schema: baseProject.schema }) } finally { c.release() }
    store = pgStore
    closeStore = () => pgStore.close()
    log(t('db', { where: t('dbUrl') }))
  } else {
    const local = await openLocalStore({ dir: env.AITEAM_LOCAL_DB ?? join(stateDir, 'db'), schema: baseProject.schema })
    store = local.store
    closeStore = local.close
    log(t('db', { where: `${t('dbLocal')} ${env.AITEAM_LOCAL_DB ?? join(stateDir, 'db')}` }))
  }
  await agentsSync({ store, project: baseProject, roles })

  // ── Telegram（通知＋回覆） ──
  let tg: TelegramApi | null = null
  let botName = ''
  if (env.TELEGRAM_BOT_TOKEN) {
    try {
      tg = telegramApi(env.TELEGRAM_BOT_TOKEN, o.fetch as never)
      botName = (await tg.getMe()).username
    } catch (e) {
      log(String((e as Error).message))
      tg = null
    }
  }
  /** 通知送到哪：設定檔的 TELEGRAM_CHAT_ID，或綁定時記下的那個對話 */
  const ownerChat = async (): Promise<string | null> => env.TELEGRAM_CHAT_ID || ((await store.getSetting('system', 'telegram_owner_chat'))?.value as string | null) || null
  const send = async (text: string) => {
    if (!tg) return
    const chat = await ownerChat()
    if (chat) await tg.sendMessage(chat, text).catch(() => undefined)
  }
  const notify = async (text: string, meta?: NotifyMeta) => {
    // 每位員工的「已做」告知照開關（agent_notify_<id>，同步時預設開）
    if (meta?.kind === 'done' && meta.agentId) {
      const f = await store.getFlag(`agent_notify_${meta.agentId}`).catch(() => null)
      if (f && !f.enabled) return
    }
    await send(text)
  }
  const project: ResolvedProject = Object.freeze({ ...baseProject, notify })

  // ── AI ──
  const { runner, found } = await autoModelRouter({ env, findBin: (n) => findBin(n, env, env[`${n.toUpperCase()}_BIN`]) })
  log(t('ai', { s: found.sources.length ? found.sources.map((s) => s.label).join('、') : t('noAi') }))

  // ── 團隊 ──
  const decisionsDir = join(o.cwd, 'decisions')
  const decisions = () => (existsSync(decisionsDir) ? loadDecisions(decisionsDir, project.locale).decisions : [])
  const guard = createAiGuard({ store, timezone: project.timezone, locale: project.locale })
  const memory = createTeamMemory({ store, runner: runner ?? undefined, guard, decisions, timezone: project.timezone, projectKey: project.key, locale: project.locale })
  const checker = createOutputChecker({ decisions, locale: project.locale })
  const core: AgentCore = createAgentCore({ project, store, onOwnerDecision: memory.learnFromOwnerDecision })
  for (const r of roles) core.defineRole(r)
  const alertsCore = createOwnerAlerts({ core, sources: coreAlertSources({}) })
  const alerts = {
    raise: async (i: { kind: string; key: string; title: string; body?: string; meta?: Record<string, unknown> }) => {
      const r = await alertsCore.raise(i)
      await send(tr(M, project.locale)('alert', { title: i.title, body: i.body ?? '' }))
      return r
    },
  }
  const inbox = createInbox({ core, runner: runner ?? undefined, guard, context: memory, checker, alerts, notify })
  registerInboxActions(core, inbox)
  const today = new Date(core.now()).toISOString().slice(0, 10)
  const pm = roles.some((r) => r.id === 'pm') ? registerPmTeam({ inbox, runner: runner ?? undefined, guard, cadence: createCadence({ anchor: today, timezone: project.timezone }), prdPath: join(o.cwd, 'docs', 'spec', `${project.key}-prd.html`) }) : null
  const rooms = createMeetingRooms({ core, runner: runner ?? undefined, guard, checker })
  const duty = createDutyWatch({ core, jobs: coreDutyJobs(project.locale).filter((j) => roles.some((r) => r.id === j.owner)) })
  const chat = createChatApprovals({ core })

  // ── 老闆在 Telegram 講的話 ──
  const chatHandler = async (m: { userId: string; chatId: string; text: string; replyToText: string | null }) => {
    const reply = await chat.handle({ channel: 'telegram', userId: m.userId, chatId: m.chatId, text: m.text, replyToText: m.replyToText })
    const who = await chat.deciderOf('telegram', m.userId)
    if (who && !env.TELEGRAM_CHAT_ID) await store.setSetting('system', 'telegram_owner_chat', m.chatId, who)
    if (reply !== null || !who) return reply
    // 不是決定待確認的話：交給營運長（沒有就第一位員工）當一件工作處理，做完回覆
    const to = roles.find((r) => r.id === 'coo')?.id ?? roles.find((r) => r.id === 'assistant')?.id ?? roles[0]?.id
    if (!to) return null
    const r2 = await askTeam(m.text, { channel: 'telegram', chatId: m.chatId, by: who })
    return tr(M, project.locale)('gotIt', { who: r2.to })
  }
  let poller: ReturnType<typeof telegramPoller> | null = null
  if (tg) {
    log(t('tgOn', { bot: botName }))
    const offset = Number((await store.getSetting('system', 'telegram_offset'))?.value ?? 0)
    poller = telegramPoller({ api: tg, offset, onMessage: chatHandler, onOffset: (n) => { void store.setSetting('system', 'telegram_offset', n, 'system') }, onError: (e) => log(`Telegram：${e.message}`) })
    const bound = (await store.listSettings('system', 'chat_bind:telegram:')).some((s) => isDecider(project.deciders, (s.value as { username?: string } | null)?.username ?? ''))
    if (!bound && !env.TELEGRAM_CHAT_ID) {
      const c = await chat.createBindCode(owner)
      if (c.ok) log(t('tgBind', { code: c.code, bot: botName, who: owner }))
    }
  } else {
    log(t('tgOff'))
  }

  // ── 儀表板＋本機工人的 API ──
  const cronSecret = env.KIT_CRON_SECRET || 'local-only'
  const apiToken = randomBytes(24).toString('base64url')
  const askTeam = async (text: string, from?: { channel: string; chatId?: string; by?: string }) => {
    const to = roles.find((r) => r.id === 'coo')?.id ?? roles.find((r) => r.id === 'assistant')?.id ?? roles[0]?.id
    if (!to) throw new Error('no staff')
    const { id } = await core.createTask({ createdBy: from?.by ?? owner, assignee: to, type: OWNER_CHAT, title: text.slice(0, 120), payload: { detail: text.slice(0, 4000), ...(from ? { from_chat: from } : {}) } })
    return { taskId: id, to: core.getRole(to)?.title ?? to }
  }
  // 健康檢查：只看 start 自己會跑的排程（收件匣、PM 每日；有開本機開發才看它），AI 用偵測到的
  const doctor = async () => {
    const pool = (store as PgStore).pool
    let applied: Record<string, string> | undefined
    if (pool) { const c = await pool.connect(); try { applied = await appliedMigrations(c, project.schema) } finally { c.release() } }
    const want = ['inbox', 'pm_daily', ...(o.withDev ? ['local_dev'] : [])]
    const r = await runDoctor({ store, project, roles, applied, env, projectDir: o.cwd, duty: coreDutyJobs(project.locale).filter((j) => want.includes(j.key) && roles.some((x) => x.id === j.owner)) })
    return { ok: r.ok, text: `${doctorText(r, project.locale)}\n${aiDetectText(found, project.locale)}` }
  }
  const secretsFile = join(stateDir, 'dashboard.json')
  let secrets: { token: string; session: string }
  try { secrets = JSON.parse(readFileSync(secretsFile, 'utf8')) } catch { secrets = { token: randomBytes(24).toString('base64url'), session: randomBytes(24).toString('base64url') } }
  if (!existsSync(secretsFile)) { mkdirSync(stateDir, { recursive: true }); writeFileSync(secretsFile, JSON.stringify(secrets)); if (process.platform !== 'win32') chmodSync(secretsFile, 0o600) }
  const dash = await startDashboard({ core, owner, cronSecret, secrets, port: o.port ?? Number(env.AITEAM_PORT || 4317), apiToken, doctor, onAsk: (text) => askTeam(text, { channel: 'cli', by: owner }) })
  log(t('dash', { url: dash.url }))
  // 給 npx ai-team-kit status／approve／ask 找到這個伺服器（只有自己讀得到）
  const infoFile = serverInfoFile(stateDir)
  writeServerInfo(infoFile, { pid: process.pid, port: dash.port, token: apiToken, url: dash.url, startedAt: new Date().toISOString(), cwd: o.cwd })

  // ── 排班 ──
  let lastDaily = ''
  let lastHour = -1
  let lastDev = 0
  async function replyFinishedChats() {
    const rows = await store.listTasks({ type: OWNER_CHAT, status: ['done', 'failed', 'cancelled'], limit: 20 })
    for (const r of rows) {
      const p = (r.payload ?? {}) as { from_chat?: { chatId?: string }; replied?: boolean }
      if (p.replied || !p.from_chat?.chatId || !tg) continue
      const res = (r.result ?? {}) as { summary?: string; error?: string; reason?: string }
      const who = core.getRole(r.assignee)?.title ?? r.assignee
      // 團隊實際回覆的內容（這張與子任務底下的留言）優先；沒有才用收尾摘要
      const chatOf = (x: { payload?: unknown }) => (((x.payload ?? {}) as { chat?: { by?: string; text?: string; at?: string }[] }).chat ?? []).filter((c) => c.text)
      const kids = await store.listTasks({ parentTaskId: r.id, limit: 20 })
      const replies = [...chatOf(r), ...kids.flatMap(chatOf)].sort((a, b) => String(a.at).localeCompare(String(b.at))).map((c) => `${core.getRole(c.by ?? '')?.title ?? c.by}：${c.text}`)
      const text = r.status === 'done' ? tr(M, project.locale)('chatDone', { who, text: replies.length ? replies.join('\n\n') : res.summary ?? r.title }) : tr(M, project.locale)('chatFailed', { who, text: res.error ?? res.reason ?? r.status })
      await tg.sendMessage(p.from_chat.chatId, text).catch(() => undefined)
      await store.updateTask(r.id, { payload: { ...p, replied: true } as never })
    }
  }
  async function tick() {
    try {
      const now = core.now()
      const local = new Date(now.toLocaleString('en-US', { timeZone: project.timezone }))
      const day = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`
      if (day !== lastDaily && local.getHours() >= 8) {
        lastDaily = day
        if (pm) { const made = await pm.ensureDailyTasks(); await store.insertDutyRun({ job: 'pm_daily', ok: true, result: { made: made.length } }) }
        await duty.ensureReviewTasks()
      }
      // 這台電腦就是工作主機：每輪記一次心跳（健康檢查看這個）
      await store.setSetting('system', 'local_heartbeat', { at: now.toISOString() }, 'start')
      await inbox.sweep()
      const ran = await inbox.runInbox({ deadlineMs: 120_000 })
      // 跟本機排程一樣回報一聲（職責巡查讀進來記在負責人名下；健康檢查看這張）
      await store.insertDutyRun({ job: 'inbox', ok: true, result: { tasks: Array.isArray(ran) ? ran.length : 0 } })
      await rooms.sweep()
      if (local.getHours() !== lastHour) {
        lastHour = local.getHours()
        await duty.runDutyWatch()
        await alertsCore.run().catch(() => undefined)
      }
      await replyFinishedChats()
      if (o.withDev && Date.now() - lastDev > 10 * 60_000) {
        lastDev = Date.now()
        await runDevOnce({ env: { ...env, KIT_DEV_REPO: env.KIT_DEV_REPO ?? o.cwd, KIT_API_BASE: `http://127.0.0.1:${dash.port}`, KIT_CRON_SECRET: cronSecret }, log })
      }
    } catch (e) {
      log(tr(M, project.locale)('tickErr', { e: (e as Error).message }))
    }
  }

  log(t('started', { name: project.name, n: roles.length }))
  const stop = async () => {
    removeServerInfo(infoFile)
    poller?.stop()
    clearInterval(timer)
    await new Promise<void>((r) => dash.server.close(() => r()))
    await closeStore()
  }
  let timer: NodeJS.Timeout | undefined
  await tick()
  if (o.once) {
    if (poller) await poller.once().catch(() => 0)
    await replyFinishedChats()
    await stop()
    return { core, store, inbox, chat, dashboard: dash, stop, tick }
  }
  poller?.start()
  log(t('stop'))
  timer = setInterval(() => { void tick() }, o.tickMs ?? 60_000)
  return { core, store, inbox, chat, dashboard: dash, stop, tick }
}
