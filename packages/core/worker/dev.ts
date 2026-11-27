/**
 * 技術長本機開發工人一輪（原本 templates/worker/dev/run.sh＋prompt.py＋devq.py，改成純 Node，各平台都能跑）。
 * 工作主機的排程（launchd／systemd／cron／Windows 工作排程器）每 10 分鐘叫一次 `npx ai-team-kit worker dev`；一次只做一張。
 *
 *   1. PAUSE 存在＝暫停；上一輪還在跑（鎖）＝跳過；開關 ai_local_dev 關著＝跳過
 *   2. 只在 KIT_DEV_BRANCH 分支動手；共用檔有沒 commit 的改動＝別人在改，這輪不拿
 *   3. dev_claim 拿一張 → 叫 claude -p 改程式 → 收尾檢查過了才用**明確檔案路徑** commit（**絕不推**）→ dev_done／dev_fail
 *
 * 跟 bash 版比，多擋了這些（11/27 審查）：
 *   - 設定檔不 source（不執行）；金鑰（KIT_CRON_SECRET 等）只留在工人自己，claude 與收尾檢查拿到的是乾淨的環境
 *   - claude 不能跑任意 npm script（拿掉 npm run:*）；不能改 .git、不能讀工人的設定資料夾；任務文字一律當資料（prompt.ts）
 *   - claude 跑完先比對 .git/config 與 hooks 有沒有被動過，被動過整輪作廢
 *   - 工人自己的 git 一律關 hooks、fsmonitor；commit 帶 --no-verify
 *   - 只 commit 回報清單裡、真的改過、在專案裡、不是連結、不是資料夾、不是 .env 的檔案
 *
 * 設定（環境變數，或 KIT_DEV_ENV 指的設定檔；設定檔只讀進記憶體）：
 *   KIT_DEV_REPO（必填）、KIT_API_BASE、KIT_CRON_SECRET、KIT_DEV_DIR（預設 ~/.ai-team-kit/dev）、KIT_DEV_BRANCH（預設 dev）、
 *   KIT_DEV_CHECK（收尾檢查指令，例 npm run ci）、KIT_DEV_SHARED（共用檔，空白分隔）、KIT_CLAUDE_AGENT、CLAUDE_BIN、
 *   KIT_DEV_MAX_MIN（一張最多幾分鐘，預設 150）、KIT_DEV_ALLOWED_DOMAINS（沙箱裡准連的網域，空白分隔，預設 registry.npmjs.org）、
 *   KIT_DEV_MODEL_LIGHT／STANDARD／HEAVY（各難度用哪個模型，預設 haiku／sonnet／opus；失敗過自動升一級）、
 *   KIT_DEV_AGENT（寫程式的 AI 工具：auto 預設＝有哪個用哪個、claude 優先｜claude｜codex｜gemini；後兩個實驗性，要 KIT_DEV_AGENT_EXPERIMENTAL=1，模型名照那一家的填 KIT_DEV_MODEL_*）、
 *   KIT_DEV_SANDBOX（預設 on；原生 Windows 沒有沙箱，要用 WSL2，或設 off 明講自己承擔風險跑）
 */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, appendFileSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import { acquireLock, aiLocalClient, changedPaths, cleanEnv, findBin, git, loadConfig, runProcess, type Env } from './common'
import { devPrompt, parseDevResult, type DevTask } from './prompt'
import { classifyDifficulty } from '../models'
import { tr } from '../i18n'
import { M, workerLocale } from './messages'

export const DEV_AGENTS = ['claude', 'codex', 'gemini'] as const
export type DevAgent = (typeof DEV_AGENTS)[number]

export const DEV_ALLOWED_TOOLS = [
  'Read', 'Grep', 'Glob', 'Edit', 'Write',
  'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)',
  'Bash(ls:*)', 'Bash(grep:*)', 'Bash(head:*)', 'Bash(tail:*)', 'Bash(wc:*)',
  'Bash(npm test:*)', 'Bash(npx tsc:*)', 'Bash(npx vitest:*)', 'Bash(npx eslint:*)',
]

/** 工人自己的資料夾與常見金鑰位置：AI 讀不到（檔案工具用權限規則擋、Bash 與它叫起來的程式用沙箱擋） */
export function secretDirs(stateDir: string): string[] {
  const h = homedir()
  return [...new Set([stateDir, join(h, '.ai-team-kit'), join(h, '.ssh'), join(h, '.aws'), join(h, '.config', 'gh'), join(h, '.gnupg')])]
}
const ruleAbs = (p: string) => `//${p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '').replace(/^\/+/, '')}/**`

/**
 * 檔案工具的擋法（權限規則；Read 擋了 Edit、Write 也一起擋）。注意：這層只管 Claude 自己的檔案工具與 cat／head 這類指令，
 * 擋不住 npm test 跑起來的 node 自己開檔——那一層靠沙箱（devSandboxSettings）。
 */
export function devDisallowedTools(stateDir: string): string[] {
  return [
    'Bash(git push:*)', 'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(git clean:*)', 'Bash(git reset:*)', 'Bash(git checkout:*)',
    'Bash(git stash:*)', 'Bash(git rebase:*)', 'Bash(git config:*)', 'Bash(git -c:*)', 'Bash(sed -i:*)', 'Bash(npm run:*)', 'Bash(npx -y:*)',
    'Bash(curl:*)', 'Bash(wget:*)', 'WebFetch', 'WebSearch',
    'Read(**/.env*)', 'Edit(**/.env*)', 'Write(**/.env*)',
    'Edit(.git/**)', 'Write(.git/**)', 'Edit(**/.git/**)', 'Write(**/.git/**)',
    ...secretDirs(stateDir).map((d) => `Read(${ruleAbs(d)})`),
  ]
}

/**
 * Claude Code 沙箱設定（--settings 傳進去，檔案放工人資料夾、不在專案裡，AI 改不到）：
 * Bash 跟它叫起來的所有程式（npm test → node）都在沙箱裡：讀不到金鑰資料夾、寫不到 .git 設定與 hooks、只連得到允許的網域。
 * 沙箱不能用（例：原生 Windows）就不跑（failIfUnavailable），除非設定 KIT_DEV_SANDBOX=off 明講自己承擔風險。
 */
export function devSandboxSettings(repo: string, stateDir: string, domains: string[]): Record<string, unknown> {
  const dot = join(repo, '.git')
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      filesystem: {
        denyRead: secretDirs(stateDir),
        denyWrite: [join(dot, 'config'), join(dot, 'hooks'), join(dot, 'info'), stateDir],
      },
      network: { allowedDomains: domains },
    },
    permissions: { deny: devDisallowedTools(stateDir), disableBypassPermissionsMode: 'disable' },
  }
}

export interface DevRunOptions {
  env?: Env
  /** 測試用：換 fetch */
  fetch?: typeof fetch
  log?: (line: string) => void
}

export interface DevRunResult {
  outcome: 'paused' | 'locked' | 'flag_off' | 'wrong_branch' | 'shared_dirty' | 'idle' | 'committed' | 'failed' | 'error'
  detail?: string
  taskId?: string
  commit?: string
}

/** .git/config、hooks、info 的指紋：claude 跑完要一樣，不一樣代表被動過 */
function gitFingerprint(repo: string): string {
  const h = createHash('sha256')
  const gitDir = join(repo, '.git')
  const add = (p: string) => {
    if (!existsSync(p)) return
    const st = lstatSync(p)
    h.update(`${relative(gitDir, p)}|${st.isSymbolicLink() ? 'L' : st.isDirectory() ? 'D' : 'F'}|`)
    if (st.isDirectory()) for (const n of readdirSync(p).sort()) add(join(p, n))
    else if (st.isFile()) h.update(readFileSync(p))
  }
  for (const n of ['config', 'hooks', 'info', 'config.worktree']) add(join(gitDir, n))
  return h.digest('hex')
}

/** 回報的檔案只收：字串、相對路徑、正規化後還在專案裡、不在 .git、不是 .env、真的存在的一般檔案（不是資料夾、不是連結） */
export function safeReportedFiles(repo: string, files: unknown): { ok: string[]; rejected: string[] } {
  const ok: string[] = []
  const rejected: string[] = []
  const root = realpathSync(repo)
  for (const f of Array.isArray(files) ? files : []) {
    if (typeof f !== 'string' || !f.trim()) { rejected.push(String(f)); continue }
    const n = normalize(f.trim()).replace(/\\/g, '/').replace(/^\.\//, '')
    const parts = n.split('/')
    const full = join(root, n)
    const bad =
      isAbsolute(f) || /^[A-Za-z]:/.test(f) || n === '.' || n === '' || parts.includes('..') || parts[0] === '.git' || parts.includes('.git') ||
      parts.some((p) => p.startsWith('.env')) || !existsSync(full)
    if (bad) { rejected.push(f); continue }
    const st = lstatSync(full)
    if (!st.isFile() || st.isSymbolicLink() || !realpathSync(full).startsWith(root + sep)) { rejected.push(f); continue }
    if (!ok.includes(n)) ok.push(n)
  }
  return { ok, rejected }
}

export async function runDevOnce(o: DevRunOptions = {}): Promise<DevRunResult> {
  const env = loadConfig(o.env ?? process.env, 'KIT_DEV_ENV')
  const locale = workerLocale(env)
  const t = tr(M, locale)
  const devDir = env.KIT_DEV_DIR || join(homedir(), '.ai-team-kit', 'dev')
  mkdirSync(join(devDir, 'logs'), { recursive: true })
  const logFile = join(devDir, 'logs', `dev-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.log`)
  const log = (s: string) => {
    o.log?.(s)
    try { appendFileSync(logFile, `${s}\n`) } catch { /* 記錄寫不進去不影響 */ }
  }
  log(`== ${new Date().toISOString()}`)

  const repo = env.KIT_DEV_REPO
  if (!repo) { log(t('needDevRepo')); return { outcome: 'error', detail: 'KIT_DEV_REPO' } }
  if (!env.KIT_API_BASE || !env.KIT_CRON_SECRET) { log(t('needApi')); return { outcome: 'error', detail: 'KIT_API_BASE' } }
  const branch = env.KIT_DEV_BRANCH || 'dev'
  const maxMin = Math.max(1, Number(env.KIT_DEV_MAX_MIN) || 150)

  if (existsSync(join(devDir, 'PAUSE'))) { log(t('paused', { s: join(devDir, 'PAUSE') })); return { outcome: 'paused' } }
  const release = acquireLock(devDir, (maxMin + 30) * 60_000)
  if (!release) { log(t('locked')); return { outcome: 'locked' } }

  const api = aiLocalClient({ apiBase: env.KIT_API_BASE, secret: env.KIT_CRON_SECRET, fetch: o.fetch })
  let hb: NodeJS.Timeout | undefined
  try {
    // 寫程式的 AI 工具：claude（預設，Claude Code 沙箱）｜codex｜gemini（實驗性，要 KIT_DEV_AGENT_EXPERIMENTAL=1）
    // auto（預設）：這台電腦有哪個就用哪個，有驗證過沙箱的 claude 優先
    let agent = (env.KIT_DEV_AGENT || 'auto').toLowerCase() as DevAgent | 'auto'
    if (agent === 'auto') {
      const pickd = DEV_AGENTS.find((a) => findBin(a, env, a === 'claude' ? env.CLAUDE_BIN : env[`${a.toUpperCase()}_BIN`]))
      if (!pickd) { log(t('noCodingAgent')); return { outcome: 'error', detail: 'no_coding_agent' } }
      agent = pickd
      log(t('autoAgent', { s: agent }))
    }
    if (!DEV_AGENTS.includes(agent)) { log(t('badAgent', { s: DEV_AGENTS.join('／') })); return { outcome: 'error', detail: 'agent' } }
    if (agent !== 'claude' && env.KIT_DEV_AGENT_EXPERIMENTAL !== '1') {
      log(t('experimental', { s: agent }))
      return { outcome: 'error', detail: 'agent_experimental' }
    }
    const binName = agent === 'claude' ? 'claude' : agent
    const claude = findBin(binName, env, agent === 'claude' ? env.CLAUDE_BIN : env[`${agent.toUpperCase()}_BIN`])
    if (!claude) { log(t('binNotFound', { bin: binName, key: agent === 'claude' ? 'CLAUDE_BIN' : `${agent.toUpperCase()}_BIN` })); return { outcome: 'error', detail: binName } }

    try {
      const f = await api({ action: 'flag', key: 'ai_local_dev' })
      if (f.on !== true) { log(t('flagOff')); return { outcome: 'flag_off' } }
    } catch (e) {
      log(t('flagFailed', { s: (e as Error).message }))
      return { outcome: 'error', detail: 'flag' }
    }

    const cur = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], env)).trim()
    if (cur !== branch) { log(t('wrongBranch', { cur, want: branch })); return { outcome: 'wrong_branch' } }
    const shared = (env.KIT_DEV_SHARED ?? '').split(/\s+/).filter(Boolean)
    if (shared.length) {
      const dirty = await changedPaths(repo, env, shared)
      if (dirty.size) { log(t('sharedDirty', { s: [...dirty].join(' ') })); return { outcome: 'shared_dirty' } }
    }

    const claim = await api({ action: 'dev_claim', worker: hostname().split('.')[0].slice(0, 60) || 'worker' })
    const task = claim.task as DevTask | null | undefined
    if (!task?.id) { log(t('idle')); return { outcome: 'idle' } }
    const tid = String(task.id)
    const fails = Number(task.fails ?? 0)
    log(t('claimed', { id: tid, type: task.type, fails }))

    const fail = async (reason: string): Promise<DevRunResult> => {
      log(t('failed', { s: reason }))
      await api({ action: 'dev_fail', taskId: tid, reason: reason.slice(0, 900) }).catch((e) => log(t('reportFailed', { s: (e as Error).message })))
      return { outcome: 'failed', taskId: tid, detail: reason }
    }

    hb = setInterval(() => { api({ action: 'dev_heartbeat', taskId: tid }).catch(() => undefined) }, 600_000)

    // 難度 → 模型（KIT_DEV_MODEL_LIGHT／STANDARD／HEAVY，預設 haiku／sonnet／opus；設成空字串＝用 claude 自己的預設）
    const level = classifyDifficulty({ type: task.type, title: task.tool ?? null, payload: { ...(task.payload ?? {}), need: task.need ?? '' }, fails }, {}, locale).level
    const modelEnv = { light: env.KIT_DEV_MODEL_LIGHT, standard: env.KIT_DEV_MODEL_STANDARD, heavy: env.KIT_DEV_MODEL_HEAVY }[level]
    const model = modelEnv ?? (agent === 'claude' ? { light: 'haiku', standard: 'sonnet', heavy: 'opus' }[level] : '')
    log(t('level', { level, model }))
    const sandboxOn = (env.KIT_DEV_SANDBOX ?? 'on').toLowerCase() !== 'off'
    if (sandboxOn && process.platform === 'win32' && agent !== 'codex') return fail(t('noWinSandbox'))
    const domains = (env.KIT_DEV_ALLOWED_DOMAINS ?? 'registry.npmjs.org').split(/\s+/).filter(Boolean)
    const settingsFile = join(devDir, 'claude-settings.json')
    writeFileSync(settingsFile, JSON.stringify(sandboxOn ? devSandboxSettings(repo, devDir, domains) : { permissions: { deny: devDisallowedTools(devDir) } }, null, 2))
    if (!sandboxOn) log(t('sandboxOff'))

    const before = gitFingerprint(repo)
    const prompt = devPrompt(task, repo, branch, locale)
    const lastMsgFile = join(devDir, 'logs', `${tid.replace(/[^A-Za-z0-9_-]/g, '_')}.last.txt`)
    const claudeArgs = [
      '-p', prompt,
      ...(env.KIT_CLAUDE_AGENT ? ['--agent', env.KIT_CLAUDE_AGENT] : []),
      ...(model ? ['--model', model] : []),
      '--settings', settingsFile,
      '--permission-mode', 'dontAsk',
      '--allowedTools', DEV_ALLOWED_TOOLS.join(','),
      '--disallowedTools', devDisallowedTools(devDir).join(','),
      '--output-format', 'json',
    ]
    // codex：codex exec，沙箱 workspace-write、prompt 從 stdin、最後一則訊息寫到檔案
    // gemini：gemini -p，--yolo（會自動開沙箱）＋ --sandbox、輸出 JSON 的 response
    const inv =
      agent === 'codex'
        ? { args: ['exec', '--sandbox', sandboxOn ? 'workspace-write' : 'danger-full-access', '-C', repo, '--output-last-message', lastMsgFile, ...(model ? ['-m', model] : []), '-'], input: prompt }
        : agent === 'gemini'
          ? { args: ['-p', prompt, '--yolo', ...(sandboxOn ? ['--sandbox'] : []), '--output-format', 'json', ...(model ? ['-m', model] : [])], input: '' }
          : { args: claudeArgs, input: '' }
    // 乾淨環境：不帶金鑰、不帶任何 API 金鑰（一律吃訂閱／登入）；claude 不自動載入專案 CLAUDE.md（要什麼自己 Grep，省額度）
    const r = await runProcess(claude, inv.args, { cwd: repo, env: cleanEnv(env, { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' }), timeoutMs: maxMin * 60_000, input: inv.input })
    clearInterval(hb)
    hb = undefined
    log(t('exitCode', { code: r.code, timeout: r.timedOut ? t('timedOut', { min: maxMin }) : '' }))
    let text = r.stdout
    if (agent === 'codex') {
      try { text = readFileSync(lastMsgFile, 'utf8') } catch { /* 沒寫檔就用 stdout */ }
    } else if (agent === 'gemini') {
      try { text = String((JSON.parse(r.stdout) as { response?: string }).response ?? r.stdout) } catch { /* 原文 */ }
    } else try {
      const j = JSON.parse(r.stdout) as { result?: string; permission_denials?: { tool_name?: string; tool_input?: unknown }[] }
      text = String(j.result ?? r.stdout)
      for (const x of (j.permission_denials ?? []).slice(0, 20)) log(t('denied', { tool: String(x.tool_name), s: JSON.stringify(x.tool_input).slice(0, 200) }))
    } catch { /* 不是 JSON 就用原文 */ }
    writeFileSync(join(devDir, 'logs', `${tid.replace(/[^A-Za-z0-9_-]/g, '_')}.out`), text)

    if (gitFingerprint(repo) !== before) return fail(t('gitTouched'))
    const res = parseDevResult(text)
    if (!res) return fail(t('noResult', { code: r.code, timeout: r.timedOut ? t('timedOutInner', { min: maxMin }) : '', tail: text.slice(-400).replace(/\s+/g, ' ') }))
    if (!res.ok) return fail(res.reason || t('noReason'))

    const files = safeReportedFiles(repo, res.files)
    if (files.rejected.length) log(t('rejected', { s: files.rejected.join(t('listSep')) }))
    if (!files.ok.length) return fail(t('noFiles'))
    const changed = await changedPaths(repo, env, files.ok)
    const toCommit = files.ok.filter((f) => changed.has(f))
    if (!toCommit.length) return fail(t('noChanges'))

    if (env.KIT_DEV_CHECK) {
      // 收尾檢查跑的是專案（含 claude 剛寫的）程式碼：一樣用乾淨環境，拿不到工人的金鑰
      const c = await runProcess(env.KIT_DEV_CHECK, [], { cwd: repo, env: cleanEnv(env, { CI: '1' }), timeoutMs: 30 * 60_000, shell: true })
      if (c.code !== 0) return fail(t('checkFailed', { cmd: env.KIT_DEV_CHECK, s: (c.stdout + c.stderr).slice(-600).replace(/\s+/g, ' ') }))
      if (gitFingerprint(repo) !== before) return fail(t('checkGitTouched'))
      log(t('checkPassed'))
    }

    const msg = `${(res.message ?? '').split('\n')[0].slice(0, 200) || t('commitFallback', { type: task.type })}

${t('commitBody', { type: task.type, id: tid })}

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
    const msgFile = join(devDir, 'logs', `${tid.replace(/[^A-Za-z0-9_-]/g, '_')}.msg`)
    writeFileSync(msgFile, msg)
    try {
      await git(repo, ['add', '--', ...toCommit], env)
      await git(repo, ['commit', '--no-verify', '-q', '-F', msgFile, '--', ...toCommit], env)
    } catch (e) {
      return fail(t('commitFailed', { s: (e as Error).message }))
    }
    const sha = (await git(repo, ['rev-parse', 'HEAD'], env)).trim()
    const done = await api({ action: 'dev_done', taskId: tid, commit: sha, summary: String(res.summary ?? '').slice(0, 1400), files: toCommit })
    log(t('reported', { s: JSON.stringify(done) }))
    log(t('committed', { s: sha }))
    return { outcome: 'committed', taskId: tid, commit: sha }
  } catch (e) {
    log(t('error', { s: (e as Error).message }))
    return { outcome: 'error', detail: (e as Error).message }
  } finally {
    if (hb) clearInterval(hb)
    release()
  }
}
