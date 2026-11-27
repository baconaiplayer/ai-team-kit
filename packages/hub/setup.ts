/**
 * office-hub 安裝準備（原本 bin/office-hub-setup.sh，改成純 Node、各平台都能跑）：產設定檔、常駐服務、Cloudflare Tunnel 設定。
 * **只產檔、不載入、不連外、不碰任何專案**；印安裝指令，要老闆說才裝。
 *
 *   office-hub setup [--hostname hub.example.com] [--tunnel-id <id>] [--platform macos|linux|windows] [--apply]
 *
 *   ~/.ai-team-kit/hub.env                 沒有才建（HUB_SECRET／HUB_SERVICE_KEY／HUB_CLIENT_KEY 用亂數；HUB_DATABASE_URL 要自己填）
 *   ~/.ai-team-kit/office-hub/<平台>/       常駐服務：macOS launchd（KeepAlive）、Linux systemd（Restart=always）、Windows 工作排程器（開機登入就跑）
 *   ~/.ai-team-kit/office-hub/cloudflared.yml  Tunnel 設定
 * 服務用 HUB_ENV_FILE 指到設定檔（serve 自己讀，不 source、不執行），金鑰不寫進服務檔。
 */
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectPlatform } from '../core/cli/schedule'
import { tr, type Locale } from '../core/i18n'
import { HUB_DEV, HUB_SETUP } from './messages'

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const sd = (s: string) => (/[\s"'\\$%]/.test(s) ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"` : s)

export interface HubSetupOptions {
  hostname?: string
  tunnelId?: string
  platform?: 'macos' | 'linux' | 'windows'
  stateDir?: string
  node?: string
  apply?: boolean
  labelPrefix?: string
  /** 說明用什麼語言（預設 zh-TW） */
  locale?: Locale
}

export function hubSetup(o: HubSetupOptions = {}): { files: string[]; install: string[]; notes: string[] } {
  const t = tr(HUB_SETUP, o.locale ?? 'zh-TW')
  const d = tr(HUB_DEV, o.locale ?? 'zh-TW')
  const host = o.hostname ?? 'hub.example.com'
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error(d('hostnameBad', { h: host }))
  const tid = o.tunnelId ?? '<TUNNEL_ID>'
  if (/[\s\r\n]/.test(tid)) throw new Error(d('tunnelBad'))
  const platform = o.platform ?? detectPlatform()
  const state = resolve(o.stateDir ?? join(homedir(), '.ai-team-kit'))
  const out = join(state, 'office-hub')
  const envFile = join(state, 'hub.env')
  const node = o.node ?? process.execPath
  const bin = join(KIT, 'bin', 'office-hub.mjs')
  const label = `${o.labelPrefix ?? 'local.aiteam'}.office-hub`
  const logs = join(out, 'logs')
  const files: string[] = []
  const install: string[] = []
  const notes: string[] = []
  const write = (p: string, content: string, mode?: number) => {
    files.push(p)
    if (!o.apply) return
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
    if (mode && process.platform !== 'win32') chmodSync(p, mode)
  }

  if (!existsSync(envFile)) {
    const r = () => randomBytes(36).toString('base64url').slice(0, 48)
    const tpl = readFileSync(join(KIT, 'packages', 'hub', 'deploy', 'hub.env.example'), 'utf8')
    write(envFile, tpl.replace(/^HUB_SECRET=.*$/m, `HUB_SECRET=${r()}`).replace(/^HUB_SERVICE_KEY=.*$/m, `HUB_SERVICE_KEY=${r()}`).replace(/^HUB_CLIENT_KEY=.*$/m, `HUB_CLIENT_KEY=${r()}`).replace(/^HUB_PUBLIC_URL=.*$/m, `HUB_PUBLIC_URL=https://${host}`), 0o600)
    notes.push(t('envCreated', { f: envFile }))
  } else {
    notes.push(t('envExists', { f: envFile }))
  }
  const port = (() => {
    try { return readFileSync(envFile, 'utf8').match(/^HUB_PORT=(\d+)/m)?.[1] ?? '8787' } catch { return '8787' }
  })()

  if (platform === 'macos') {
    const p = join(out, 'macos', `${label}.plist`)
    write(p, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(node)}</string><string>${xml(bin)}</string><string>serve</string></array>
  <key>EnvironmentVariables</key><dict><key>HUB_ENV_FILE</key><string>${xml(envFile)}</string></dict>
  <key>WorkingDirectory</key><string>${xml(KIT)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(join(logs, 'office-hub.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(logs, 'office-hub.err.log'))}</string>
</dict>
</plist>
`)
    install.push(`mkdir -p ${logs} && cp ${p} ~/Library/LaunchAgents/ && launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/${label}.plist`)
  } else if (platform === 'linux') {
    const p = join(out, 'linux', 'aiteam-office-hub.service')
    write(p, `[Unit]
Description=${t('unit')}
After=network.target

[Service]
Environment=${sd(`HUB_ENV_FILE=${envFile}`)}
WorkingDirectory=${sd(KIT)}
ExecStart=${[node, bin, 'serve'].map(sd).join(' ')}
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`)
    install.push(`mkdir -p ~/.config/systemd/user && cp ${p} ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable --now aiteam-office-hub.service`)
    notes.push(t('linger'))
  } else {
    const p = join(out, 'windows', 'aiteam-office-hub.cmd')
    write(p, ['@echo off', `set "HUB_ENV_FILE=${envFile.replace(/"/g, '')}"`, `if not exist "${logs}" mkdir "${logs}"`, `:loop`, `"${node}" "${bin}" serve >> "${logs}\\office-hub.log" 2>&1`, 'timeout /t 10 /nobreak >nul', 'goto loop', ''].join('\r\n'))
    install.push(`schtasks /Create /F /TN "aiteam\\office-hub" /SC ONLOGON /TR "\\"${p}\\""`)
  }

  const cf = readFileSync(join(KIT, 'packages', 'hub', 'deploy', 'cloudflared.config.yml.template'), 'utf8')
    .replace(/\{\{HUB_HOSTNAME\}\}/g, host).replace(/\{\{TUNNEL_ID\}\}/g, tid).replace(/\{\{TUNNEL_NAME\}\}/g, 'office-hub')
    .replace(/\{\{HUB_PORT\}\}/g, port).replace(/\{\{CREDENTIALS_FILE\}\}/g, join(homedir(), '.cloudflared', `${tid}.json`))
  write(join(out, 'cloudflared.yml'), cf)
  install.unshift(`node ${bin} migrate   # ${t('migrateFirst', { f: envFile })}`)
  install.push(`cloudflared --config ${join(out, 'cloudflared.yml')} tunnel run   # ${t('tunnel')}`)
  return { files, install, notes }
}
