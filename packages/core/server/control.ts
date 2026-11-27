/**
 * 找到在背景上班的團隊（start 寫的 server.json）、打它的本機 API。
 * 給 `npx ai-team-kit status／approvals／approve／reject／ask／stop` 用：使用者的 AI 助理在對話框裡就能操作團隊。
 * 內建資料庫同時只能一個程式開，所以團隊在上班時一律經過它的 API，不自己開資料庫。
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export interface ServerInfo { pid: number; port: number; token: string; url: string; startedAt: string; cwd: string }

export const serverInfoFile = (stateDir: string) => join(stateDir, 'server.json')
export const stateDirOf = (key: string, env: Record<string, string | undefined> = process.env) => join(env.KIT_STATE_DIR || join(homedir(), '.ai-team-kit'), key)

export function writeServerInfo(file: string, info: ServerInfo): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(info, null, 2))
  if (process.platform !== 'win32') chmodSync(file, 0o600)
}
export function removeServerInfo(file: string): void {
  try { rmSync(file, { force: true }) } catch { /* 沒有就算了 */ }
}

/** 讀 server.json，而且那個程序還活著才算 */
export function readServerInfo(file: string): ServerInfo | null {
  if (!existsSync(file)) return null
  try {
    const info = JSON.parse(readFileSync(file, 'utf8')) as ServerInfo
    try { process.kill(info.pid, 0) } catch { return null }
    return info
  } catch {
    return null
  }
}

export async function callServer<T = unknown>(info: ServerInfo, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`http://127.0.0.1:${info.port}${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${info.token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(30_000),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 200)}`)
  return JSON.parse(text) as T
}
