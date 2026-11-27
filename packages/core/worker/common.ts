/**
 * 工作主機上的工人共用：讀設定檔、打專案後台、跑 git、清乾淨的子程序環境、鎖。
 * 純 Node（不靠 bash、python），macOS／Linux／Windows 都一樣。
 *
 * 安全原則（11/27 審查後）：
 *   - 金鑰只留在工人自己：設定檔讀進記憶體，**不放進**交給 AI（claude）或收尾檢查的子程序環境。
 *   - 工人自己跑的 git 一律關掉 hooks 與 fsmonitor（AI 改了 .git 也不會被工人執行）。
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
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
  return null
}
