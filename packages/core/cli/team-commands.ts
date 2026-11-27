/**
 * 使用者的 AI 助理在對話框裡操作團隊用的指令（全部在本機）：
 *
 *   setup [--name …]          一次做完：init → npm install → 背景上班（一句話安裝就是跑這個）
 *   start [--background]      上班（--background：背景跑，關掉對話框也不停）；--with-dev 本機開發工人也一起跑
 *   stop                      下班
 *   status                    團隊在做什麼、幾件等你決定
 *   approvals                 等你決定的事（含實際會執行什麼）
 *   approve <編號> [備註]      同意；reject <編號> <原因>；revise <編號> <要改哪裡>
 *   ask "<要做的事>"          交辦給團隊（營運長接手、派給對的人）；asks 看交辦的結果
 *   telegram setup --token …  接 Telegram（選用）
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineMessages, getLocale, normalizeLocale, setLocale, tr } from '../i18n'
import { callServer, readServerInfo, serverInfoFile, stateDirOf, type ServerInfo } from '../server/control'
import { initCommand } from './init'

const KIT_BIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'bin', 'ai-team-kit.mjs')

const M = defineMessages({
  noProject: { 'zh-TW': '這個資料夾還沒裝 AI 團隊（找不到 aiteam.config.ts）。先跑 npx ai-team-kit setup', en: 'No AI team in this folder yet (no aiteam.config.ts). Run npx ai-team-kit setup first' },
  notRunning: { 'zh-TW': '團隊沒在上班。跑 npx ai-team-kit start --background', en: 'The team is not running. Run npx ai-team-kit start --background' },
  already: { 'zh-TW': (v: { url: string }) => `團隊已經在上班了。儀表板：${v.url}`, en: (v: { url: string }) => `The team is already at work. Dashboard: ${v.url}` },
  bgStarted: { 'zh-TW': (v: { url: string; log: string }) => `團隊在背景上班了（關掉這個視窗也不會停）。\n儀表板：${v.url}\n紀錄：${v.log}\n下班：npx ai-team-kit stop`, en: (v: { url: string; log: string }) => `The team is working in the background (closing this window won't stop it).\nDashboard: ${v.url}\nLog: ${v.log}\nStop: npx ai-team-kit stop` },
  bgFailed: { 'zh-TW': (v: { log: string }) => `背景啟動失敗，看紀錄：${v.log}`, en: (v: { log: string }) => `Background start failed; see the log: ${v.log}` },
  dashOpen: { 'zh-TW': (v: { url: string }) => `已經用瀏覽器打開儀表板；沒跳出來的話複製這個完整網址：${v.url}`, en: (v: { url: string }) => `Opened the dashboard in your browser; if nothing appeared, copy this full URL: ${v.url}` },
  updateFail: { 'zh-TW': '連不到 GitHub 看最新版本，晚點再試', en: 'Could not reach GitHub to check the latest version; try again later' },
  updateLocal: { 'zh-TW': '這個專案用的是本機的模組（file:），不用更新', en: 'This project uses a local copy of the kit (file:); nothing to update' },
  updated: { 'zh-TW': (v: { from: string; to: string; restarted: boolean }) => `更新好了：${v.from} → ${v.to}${v.restarted ? '，團隊已經用新版重新上班' : ''}`, en: (v: { from: string; to: string; restarted: boolean }) => `Updated: ${v.from} → ${v.to}${v.restarted ? '; the team restarted on the new version' : ''}` },
  stopped: { 'zh-TW': '團隊下班了', en: 'The team has stopped' },
  statusHead: { 'zh-TW': (v: { name: string; n: number; on: number }) => `「${v.name}」${v.n} 位員工（${v.on} 位上班中）`, en: (v: { name: string; n: number; on: number }) => `"${v.name}": ${v.n} staff (${v.on} on duty)` },
  pendingN: { 'zh-TW': (v: { n: number }) => `等你決定：${v.n} 件${v.n ? '（npx ai-team-kit approvals 看內容）' : ''}`, en: (v: { n: number }) => `Waiting for you: ${v.n}${v.n ? ' (npx ai-team-kit approvals for details)' : ''}` },
  openN: { 'zh-TW': (v: { n: number }) => `進行中的工作：${v.n} 件`, en: (v: { n: number }) => `Work in progress: ${v.n}` },
  recent: { 'zh-TW': '最近 24 小時做的事：', en: 'Done in the last 24 hours:' },
  noneYet: { 'zh-TW': '（還沒有）', en: '(nothing yet)' },
  noPending: { 'zh-TW': '沒有等你決定的事', en: 'Nothing is waiting for you' },
  apItem: {
    'zh-TW': (v: { code: string; title: string; agent: string; why: string; effect: string; what: string; cost: string; revertible: boolean }) => `【${v.code}】${v.title}（${v.agent}）\n  為什麼：${v.why}\n  同意後：${v.effect}\n  實際會執行：${v.what}${v.cost}\n  可撤回：${v.revertible ? '可以' : '不行'}`,
    en: (v: { code: string; title: string; agent: string; why: string; effect: string; what: string; cost: string; revertible: boolean }) => `[${v.code}] ${v.title} (${v.agent})\n  Why: ${v.why}\n  If approved: ${v.effect}\n  Will run: ${v.what}${v.cost}\n  Revertible: ${v.revertible ? 'yes' : 'no'}`,
  },
  cost: { 'zh-TW': (v: { n: number }) => `（預估花費 ${v.n}）`, en: (v: { n: number }) => ` (estimated cost ${v.n})` },
  howDecide: { 'zh-TW': '決定：npx ai-team-kit approve <編號>｜reject <編號> <原因>｜revise <編號> <要改哪裡>', en: 'Decide: npx ai-team-kit approve <code> | reject <code> <reason> | revise <code> <what to change>' },
  needCode: { 'zh-TW': '要給待確認的編號（6 碼，npx ai-team-kit approvals 看）', en: 'Give the approval code (6 characters, see npx ai-team-kit approvals)' },
  needReason: { 'zh-TW': '駁回／退回要寫原因', en: 'Reject / revise needs a reason' },
  needText: { 'zh-TW': '要寫要做什麼：npx ai-team-kit ask "幫我…"', en: 'Say what to do: npx ai-team-kit ask "please …"' },
  asked: { 'zh-TW': (v: { to: string }) => `交給${v.to}了，做好會出現在 npx ai-team-kit asks（有接 Telegram 也會傳給你）`, en: (v: { to: string }) => `Handed to ${v.to}. Results show up in npx ai-team-kit asks (and on Telegram if connected)` },
  asksHead: { 'zh-TW': '交辦的事：', en: 'Things you asked for:' },
  setupInstall: { 'zh-TW': '安裝套件中（npm install，第一次要一兩分鐘）…', en: 'Installing packages (npm install, takes a minute or two the first time)…' },
  setupInstallFail: { 'zh-TW': 'npm install 失敗，看上面的訊息；修好後再跑 npx ai-team-kit setup', en: 'npm install failed; see the messages above and run npx ai-team-kit setup again' },
  setupDone: {
    'zh-TW': (v: { n: number; name: string }) => `\n裝好了：「${v.name}」的 ${v.n} 位 AI 員工已經上班。\n之後在對話框直接說就好，例如「幫我做一個會員登入功能」「團隊現在在做什麼」「有沒有要我決定的事」。`,
    en: (v: { n: number; name: string }) => `\nDone: ${v.n} AI staff of "${v.name}" are at work.\nFrom now on just say it in chat, e.g. "build a member login", "what is the team doing", "anything waiting for me?".`,
  },
  tgDone: { 'zh-TW': (v: { bot: string }) => `Telegram 接好了：@${v.bot}。重新上班後（npx ai-team-kit stop && npx ai-team-kit start --background）會印綁定碼，在 Telegram 傳給它就好`, en: (v: { bot: string }) => `Telegram connected: @${v.bot}. After restarting (npx ai-team-kit stop && npx ai-team-kit start --background) a bind code is printed; send it to the bot on Telegram` },
  tgUsage: { 'zh-TW': '用法：npx ai-team-kit telegram setup --token <BotFather 給的 token>', en: 'Usage: npx ai-team-kit telegram setup --token <token from BotFather>' },
})

const flag = (args: string[], n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }

async function projectKey(cwd: string): Promise<string | null> {
  const f = join(cwd, 'aiteam.config.ts')
  if (!existsSync(f)) return null
  const m = readFileSync(f, 'utf8').match(/key:\s*["']([a-z][a-z0-9-]{1,38})["']/)
  return m ? m[1] : null
}
async function projectLocale(cwd: string) {
  const f = join(cwd, 'aiteam.config.ts')
  const m = existsSync(f) ? readFileSync(f, 'utf8').match(/locale:\s*["'](zh-TW|en)["']/) : null
  return m ? (m[1] as 'zh-TW' | 'en') : getLocale()
}

async function running(cwd: string, env: Record<string, string | undefined>): Promise<{ key: string; info: ServerInfo | null } | null> {
  const key = await projectKey(cwd)
  if (!key) return null
  return { key, info: readServerInfo(serverInfoFile(stateDirOf(key, env))) }
}

/** 背景上班：開一個脫離的子程序跑 start，等它寫好 server.json */
export async function startBackground(cwd: string, env: Record<string, string | undefined>, extra: string[] = []): Promise<{ ok: boolean; info: ServerInfo | null; log: string }> {
  const key = (await projectKey(cwd))!
  const dir = stateDirOf(key, env)
  mkdirSync(dir, { recursive: true })
  const log = join(dir, 'team.log')
  const fd = openSync(log, 'a')
  const child = spawn(process.execPath, [KIT_BIN, 'start', ...extra], { cwd, env: env as NodeJS.ProcessEnv, detached: true, stdio: ['ignore', fd, fd], windowsHide: true })
  child.unref()
  const file = serverInfoFile(dir)
  const since = Date.now() - 1000
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 500))
    // 啟動器會再開一層程序跑 TypeScript，所以不比程序編號：啟動之後寫的、程序還活著的就是它
    const info = readServerInfo(file)
    if (info && Date.parse(info.startedAt) >= since) return { ok: true, info, log }
    if (child.exitCode !== null) break
  }
  return { ok: false, info: null, log }
}

export async function teamCommand(cmd: string, rest: string[], cwd: string, env: Record<string, string | undefined>, out: (s: string) => void): Promise<number> {
  const lang = normalizeLocale(flag(rest, 'lang'))
  if (lang) setLocale(lang)
  const t = tr(M, lang ?? (await projectLocale(cwd)))

  if (cmd === 'setup') {
    // 一次做完：init（已經裝過就跳過）→ npm install → 背景上班
    if (!(await projectKey(cwd))) {
      const args = [...rest]
      if (!args.includes('--name')) args.push('--name', basename(resolve(cwd)))
      if (!args.includes('--yes')) args.push('--yes')
      const code = await initCommand(args, cwd, out, false)
      if (code !== 0) return code
    }
    out(t('setupInstall'))
    const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
    if (npm.status !== 0) { out(t('setupInstallFail')); return 1 }
    const r = await running(cwd, env)
    const info = r?.info ?? (await startBackground(cwd, env)).info
    if (!info) { out(t('bgFailed', { log: join(stateDirOf(r!.key, env), 'team.log') })); return 1 }
    const st = await callServer<{ project: { name: string }; team: unknown[] }>(info, '/api/status')
    out(t('bgStarted', { url: info.url, log: join(stateDirOf(r!.key, env), 'team.log') }))
    out(t('setupDone', { n: st.team.length, name: st.project.name }))
    return 0
  }

  const r = await running(cwd, env)
  if (!r) { out(t('noProject')); return 1 }

  if (cmd === 'start') {
    if (r.info) { out(t('already', { url: r.info.url })); return 0 }
    const extra = rest.filter((a) => a !== '--background')
    if (rest.includes('--background')) {
      const b = await startBackground(cwd, env, extra)
      out(b.ok && b.info ? t('bgStarted', { url: b.info.url, log: b.log }) : t('bgFailed', { log: b.log }))
      return b.ok ? 0 : 1
    }
    const { startTeam } = await import('../server/start')
    const team = await startTeam({ cwd, env, withDev: rest.includes('--with-dev'), port: flag(rest, 'port') ? Number(flag(rest, 'port')) : undefined })
    const bye = async () => { await team.stop(); process.exit(0) }
    process.on('SIGINT', bye)
    process.on('SIGTERM', bye)
    return await new Promise<number>(() => {}) // 常駐
  }

  if (cmd === 'stop') {
    if (!r.info) { out(t('notRunning')); return 0 }
    try { process.kill(r.info.pid, 'SIGTERM') } catch { /* 已經停了 */ }
    for (let i = 0; i < 40 && readServerInfo(serverInfoFile(stateDirOf(r.key, env))); i++) await new Promise((x) => setTimeout(x, 250))
    out(t('stopped'))
    return 0
  }

  if (cmd === 'telegram') {
    const token = flag(rest, 'token')
    if (rest[0] !== 'setup' || !token) { out(t('tgUsage')); return 1 }
    const { setupTelegram } = await import('../server/telegram')
    const res = await setupTelegram({ token, envFile: join(stateDirOf(r.key, env), 'env') })
    out(t('tgDone', { bot: res.bot }))
    return 0
  }

  if (!r.info) { out(t('notRunning')); return 1 }
  const info = r.info
  const json = rest.includes('--json')

  if (cmd === 'update') {
    // 換到 GitHub 上最新的版本（看 tag）→ npm install → 正在上班就重開
    const ls = spawnSync('git', ['ls-remote', '--tags', 'https://github.com/baconaiplayer/ai-team-kit.git'], { encoding: 'utf8' })
    const tags = [...String(ls.stdout).matchAll(/refs\/tags\/v(\d+)\.(\d+)\.(\d+)$/gm)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])])
    if (!tags.length) { out(t('updateFail')); return 1 }
    tags.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])
    const latest = `v${tags[0].join('.')}`
    const pkgFile = join(cwd, 'package.json')
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { dependencies?: Record<string, string> }
    const name = Object.keys(pkg.dependencies ?? {}).find((k) => k.endsWith('/ai-team-kit')) ?? '@baconaiplayer/ai-team-kit'
    const before = pkg.dependencies?.[name] ?? ''
    if (before.startsWith('file:')) { out(t('updateLocal')); return 0 }
    // 一定要指名版本安裝：只改 package.json 的話 package-lock.json 會把舊版鎖住
    const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', `${name}@github:baconaiplayer/ai-team-kit#${latest}`], { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
    if (npm.status !== 0) { out(t('setupInstallFail')); return 1 }
    const wasRunning = !!r.info
    if (r.info) {
      try { process.kill(r.info.pid, 'SIGTERM') } catch { /* 已經停了 */ }
      for (let i = 0; i < 40 && readServerInfo(serverInfoFile(stateDirOf(r.key, env))); i++) await new Promise((x) => setTimeout(x, 250))
      // 用新版的指令重開（node_modules 裡的那份）
      spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['ai-team-kit', 'start', '--background'], { cwd, stdio: 'inherit', env: env as NodeJS.ProcessEnv, shell: process.platform === 'win32' })
    }
    out(t('updated', { from: before.split('#')[1] ?? before, to: latest, restarted: wasRunning }))
    return 0
  }
  if (cmd === 'dashboard') {
    // 用瀏覽器打開儀表板（完整網址帶通行碼）
    const opener = process.platform === 'darwin' ? ['open', [info.url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', info.url]] : ['xdg-open', [info.url]]
    try { spawn(opener[0] as string, opener[1] as string[], { stdio: 'ignore', detached: true }).unref() } catch { /* 開不了就印網址 */ }
    out(t('dashOpen', { url: info.url }))
    return 0
  }
  if (cmd === 'status') {
    const s = await callServer<{ project: { name: string }; team: { on: boolean }[]; pending: number; openTasks: unknown[]; last24h: { at: string; agent: string; summary: string }[] }>(info, '/api/status')
    if (json) { out(JSON.stringify(s, null, 2)); return 0 }
    out(t('statusHead', { name: s.project.name, n: s.team.length, on: s.team.filter((x) => x.on).length }))
    out(t('pendingN', { n: s.pending }))
    out(t('openN', { n: s.openTasks.length }))
    out(t('recent'))
    if (!s.last24h.length) out(`  ${t('noneYet')}`)
    for (const a of s.last24h.slice(0, 15)) out(`  ${a.at.slice(5, 16).replace('T', ' ')} ${a.agent}：${a.summary}`)
    return 0
  }
  if (cmd === 'approvals') {
    const rows = await callServer<{ code: string; title: string; agent: string; why: string; effect: string; action: string; input: Record<string, unknown> | null; estimatedCost: number | null; revertible: boolean }[]>(info, '/api/approvals')
    if (json) { out(JSON.stringify(rows, null, 2)); return 0 }
    if (!rows.length) { out(t('noPending')); return 0 }
    for (const a of rows) {
      const input = { ...(a.input ?? {}) } as Record<string, unknown>
      delete input.decision
      const f = input.followup as { action?: string; input?: unknown } | undefined
      const what = f?.action ? `${f.action} ${JSON.stringify(f.input ?? {})}` : `${a.action} ${JSON.stringify(input)}`
      out(t('apItem', { code: a.code, title: a.title, agent: a.agent, why: a.why, effect: a.effect, what: what.slice(0, 400), cost: a.estimatedCost ? t('cost', { n: a.estimatedCost }) : '', revertible: a.revertible }))
    }
    out(t('howDecide'))
    return 0
  }
  if (cmd === 'approve' || cmd === 'reject' || cmd === 'revise') {
    const pos = rest.filter((a) => !a.startsWith('--'))
    const code = pos[0]
    if (!code) { out(t('needCode')); return 1 }
    const note = pos.slice(1).join(' ')
    if (cmd !== 'approve' && !note) { out(t('needReason')); return 1 }
    const res = await callServer<{ ok: boolean; message: string }>(info, '/api/decide', { body: { code, action: cmd, note } })
    out(json ? JSON.stringify(res) : res.message)
    return res.ok ? 0 : 1
  }
  if (cmd === 'ask') {
    const text = rest.filter((a) => !a.startsWith('--')).join(' ').trim()
    if (!text) { out(t('needText')); return 1 }
    const res = await callServer<{ to: string; taskId: string }>(info, '/api/ask', { body: { text } })
    out(json ? JSON.stringify(res) : t('asked', { to: res.to }))
    return 0
  }
  if (cmd === 'asks') {
    const rows = await callServer<{ title: string; assignee: string; status: string; result: string | null; replies?: { by: string; text: string }[] }[]>(info, '/api/asks')
    if (json) { out(JSON.stringify(rows, null, 2)); return 0 }
    out(t('asksHead'))
    if (!rows.length) out(`  ${t('noneYet')}`)
    for (const x of rows) {
      out(`  [${x.status}] ${x.title}（${x.assignee}）`)
      // 有實際回覆就印回覆內容（這才是使用者要的答案）；沒有才印收尾摘要
      if (x.replies?.length) for (const rp of x.replies) out(`    ${rp.by}：${rp.text.replace(/\n/g, '\n    ')}`)
      else if (x.result) out(`    ${x.result}`)
    }
    return 0
  }
  return 1
}

export const TEAM_COMMANDS = ['update', 'dashboard', 'setup', 'start', 'stop', 'status', 'approvals', 'approve', 'reject', 'revise', 'ask', 'asks', 'telegram']
