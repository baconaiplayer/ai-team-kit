/**
 * 工作主機上的工人共用：讀設定檔、打專案後台、跑 git、清乾淨的子程序環境、鎖。
 * 純 Node（不靠 bash、python），macOS／Linux／Windows 都一樣。
 *
 * 安全原則（11/27 審查後）：
 *   - 金鑰只留在工人自己：設定檔讀進記憶體，**不放進**交給 AI（claude）或收尾檢查的子程序環境。
 *   - 工人自己跑的 git 一律關掉 hooks 與 fsmonitor（AI 改了 .git 也不會被工人執行）。
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tr } from '../i18n'
import { M, workerLocale } from './messages'

export type Env = Record<string, string | undefined>

/** KEY=VALUE 一行一個（# 開頭是註解，值可以用單／雙引號包）。不執行任何東西（原本 bash 是 source，檔案裡有指令會被執行） */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = line.replace(/^export\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

/** process.env ＋ envFileKey 指的設定檔（設定檔優先；設定檔只進這份記憶體，不寫回 process.env） */
export function loadConfig(env: Env, envFileKey: string): Env {
  const file = env[envFileKey]
  if (!file || !existsSync(file)) return { ...env }
  return { ...env, ...parseEnvFile(readFileSync(file, 'utf8')) }
}

/** 交給 AI 與收尾檢查的環境：只留作業系統要的，金鑰、資料庫連線、API 金鑰一律不帶 */
const SAFE_ENV = [
  'PATH', 'Path', 'PATHEXT', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LANGUAGE', 'TERM', 'TMPDIR', 'TZ',
  'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramData',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'CLAUDE_CONFIG_DIR',
]
export function cleanEnv(env: Env, extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of Object.keys(env)) {
    if ((SAFE_ENV.includes(k) || k.startsWith('LC_')) && env[k] != null) out[k] = env[k]!
  }
  return { ...out, ...extra }
}

/** 打專案後台 /api/cron/ai-local（x-cron-secret）。網路錯誤丟例外，HTTP 錯誤回 body */
export function aiLocalClient(o: { apiBase: string; secret: string; fetch?: typeof fetch }) {
  const f = o.fetch ?? fetch
  return async function call(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const r = await f(`${o.apiBase.replace(/\/+$/, '')}/api/cron/ai-local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': o.secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
    const text = await r.text()
    if (r.status >= 500) throw new Error(tr(M, workerLocale(process.env))('aiLocalFailed', { status: r.status, s: text.slice(0, 200) }))
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      return { error: text.slice(0, 200) }
    }
  }
}

const pick = (env: Env, keys: string[]): Record<string, string> => Object.fromEntries(keys.filter((k) => env[k] != null).map((k) => [k, env[k]!]))

let emptyHooks: string | null = null
function emptyHooksDir(): string {
  if (!emptyHooks) {
    emptyHooks = join(tmpdir(), 'ai-team-kit-no-hooks')
    mkdirSync(emptyHooks, { recursive: true })
  }
  return emptyHooks
}

/** 工人自己跑 git：hooks 指到空資料夾、fsmonitor 關掉、環境是乾淨的（AI 改了 .git/config 也不會被執行） */
export function git(repo: string, args: string[], env: Env, o: { network?: boolean } = {}): Promise<string> {
  // network：推版工人要 fetch／push（要用到這台電腦的 git 憑證與 ssh-agent），其他一律不准連外
  const safe = ['-c', `core.hooksPath=${emptyHooksDir()}`, '-c', 'core.fsmonitor=false', ...(o.network ? [] : ['-c', 'core.sshCommand=false', '-c', 'protocol.allow=never'])]
  const runEnv = o.network ? { ...cleanEnv(env), ...pick(env, ['SSH_AUTH_SOCK', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'SSH_ASKPASS']), GIT_TERMINAL_PROMPT: '0' } : cleanEnv(env, { GIT_TERMINAL_PROMPT: '0' })
  return new Promise((ok, bad) => {
    execFile('git', [...safe, ...args], { cwd: repo, env: runEnv, maxBuffer: 32 * 1024 * 1024 }, (e, stdout, stderr) => {
      if (e) bad(new Error(tr(M, workerLocale(env))('gitFailed', { cmd: args[0], s: String(stderr || e.message).trim().slice(0, 400) })))
      else ok(stdout)
    })
  })
}

/** git status --porcelain -z 改過（含新檔）的路徑 */
export async function changedPaths(repo: string, env: Env, paths: string[] = []): Promise<Set<string>> {
  const out = await git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...paths], env)
  const parts = out.split('\0').filter(Boolean)
  const set = new Set<string>()
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    const code = p.slice(0, 2)
    set.add(p.slice(3))
    if (code[0] === 'R' || code[0] === 'C') i++ // 改名的下一段是舊名
  }
  return set
}

export interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean }

/** 跑一個子程序（逾時整組砍掉：POSIX 用 process group、Windows 用 taskkill /T） */
export function runProcess(cmd: string, args: string[], o: { cwd: string; env: Record<string, string>; timeoutMs: number; shell?: boolean; input?: string }): Promise<RunResult> {
  return new Promise((ok) => {
    const win = process.platform === 'win32'
    const p = spawn(cmd, args, { cwd: o.cwd, env: o.env, shell: o.shell ?? false, detached: !win, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    p.stdout.on('data', (d) => { if (stdout.length < 8_000_000) stdout += d })
    p.stderr.on('data', (d) => { if (stderr.length < 2_000_000) stderr += d })
    p.stdin.end(o.input ?? '')
    const kill = () => {
      timedOut = true
      try {
        if (win) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true })
        else process.kill(-p.pid!, 'SIGKILL')
      } catch { /* 已經結束 */ }
    }
    const t = setTimeout(kill, o.timeoutMs)
    p.on('error', (e) => { clearTimeout(t); ok({ code: -1, stdout, stderr: stderr + String(e.message), timedOut }) })
    p.on('close', (code) => { clearTimeout(t); ok({ code, stdout, stderr, timedOut }) })
  })
}

/** 一次只跑一輪：鎖是一個資料夾；比 staleMs 舊的鎖當成上一輪當掉、拿回來 */
export function acquireLock(dir: string, staleMs: number): (() => void) | null {
  const lock = join(dir, '.lock')
  try {
    mkdirSync(lock)
  } catch {
    try {
      if (Date.now() - statSync(lock).mtimeMs < staleMs) return null
      rmSync(lock, { recursive: true, force: true })
      mkdirSync(lock)
    } catch {
      return null
    }
  }
  return () => rmSync(lock, { recursive: true, force: true })
}

/** 找執行檔：先看設定，再看 PATH（Windows 也找 .cmd／.exe） */
export function findBin(name: string, env: Env, configured?: string): string | null {
  if (configured) return existsSync(configured) ? configured : null
  const sep = process.platform === 'win32' ? ';' : ':'
  const exts = process.platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').concat(['']) : ['']
  for (const d of (env.PATH ?? env.Path ?? '').split(sep)) {
    for (const e of exts) {
      const p = join(d, name + e.toLowerCase())
      const q = join(d, name + e)
      if (d && existsSync(p)) return p
      if (d && existsSync(q)) return q
    }
  }
  return name === 'claude' ? findBundledClaude(env) : null
}

/**
 * claude 不在 PATH 上也找得到：Claude 桌面版、VS Code／Cursor／Windsurf 的 Claude Code 擴充套件、原生安裝器都把它放在自己的資料夾。
 *   ① 正在 Claude Code 裡面跑（環境變數 CLAUDE_CODE_EXECPATH 指著自己）
 *   ② 原生安裝器：~/.local/bin/claude、~/.claude/local/claude
 *   ③ 桌面版（macOS）：~/Library/Application Support/Claude/claude-code/<版本>/<代碼>/claude.app/Contents/MacOS/claude
 *      （claude-code-vm 那個是給虛擬機的 Linux 版，不要）；Windows：%APPDATA%\Claude\claude-code\…\claude.exe
 *   ④ 編輯器擴充套件：~/.vscode、~/.vscode-insiders、~/.cursor、~/.windsurf 的 extensions/anthropic.claude-code-<版本>/resources/native-binary/claude
 * 同一處有好幾版挑最新的（照資料夾名的版本號）。
 */
export function findBundledClaude(env: Env): string | null {
  const ok = (p: string | undefined | null): p is string => !!p && existsSync(p) && statSync(p).isFile()
  if (ok(env.CLAUDE_CODE_EXECPATH) && /claude(\.exe)?$/i.test(env.CLAUDE_CODE_EXECPATH!)) return env.CLAUDE_CODE_EXECPATH!
  const home = env.HOME || env.USERPROFILE || ''
  if (!home) return null
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
  for (const p of [join(home, '.local', 'bin', exe), join(home, '.claude', 'local', exe)]) if (ok(p)) return p
  const ver = (s: string) => (s.match(/\d+(\.\d+)*/)?.[0] ?? '0').split('.').map(Number)
  const newestFirst = (names: string[]) => [...names].sort((a, b) => { const x = ver(a); const y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] ?? 0) - (x[i] ?? 0); if (d) return d } return 0 })
  const ls = (d: string) => { try { return readdirSync(d) } catch { return [] as string[] } }
  // 桌面版
  const desktopRoots = process.platform === 'darwin' ? [join(home, 'Library', 'Application Support', 'Claude', 'claude-code')] : process.platform === 'win32' ? [join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Claude', 'claude-code')] : []
  for (const root of desktopRoots) {
    for (const v of newestFirst(ls(root))) {
      for (const h of ls(join(root, v))) {
        for (const p of [join(root, v, h, 'claude.app', 'Contents', 'MacOS', 'claude'), join(root, v, h, exe)]) if (ok(p)) return p
      }
    }
  }
  // 編輯器擴充套件
  for (const editor of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf']) {
    const dir = join(home, editor, 'extensions')
    for (const e of newestFirst(ls(dir).filter((n) => n.startsWith('anthropic.claude-code-')))) {
      const p = join(dir, e, 'resources', 'native-binary', exe)
      if (ok(p)) return p
    }
  }
  return null
}
