/**
 * 工作主機的背景排程：照平台產設定檔（**只產檔、不載入**），印出安裝與移除指令，要老闆說才裝。
 *
 *   macos   launchd（~/Library/LaunchAgents）
 *   linux   systemd 使用者排程（~/.config/systemd/user，.service＋.timer）；雲端主機（Linux VM）也用這個
 *   cron    crontab（沒有 systemd 的 Linux、BSD、容器）
 *   windows 工作排程器（schtasks＋每個工作一支 .cmd）。注意：本機開發工人在原生 Windows 沒有沙箱，建議裝在 WSL2 裡用 linux／cron
 *
 * 三個工作：dev（技術長本機開發，每 10 分鐘）、release（網站自動上線，每 30 分鐘）、backup（每天 03:30）。
 * 每個工作都是 `node <模組>/bin/ai-team-kit.mjs worker <工作>`，設定檔路徑用環境變數 KIT_*_ENV 帶進去（金鑰不寫進排程檔）。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { tr, type Locale } from '../i18n'
import { SCHEDULE } from './messages'

export type SchedulePlatform = 'macos' | 'linux' | 'cron' | 'windows'
export const SCHEDULE_PLATFORMS: readonly SchedulePlatform[] = ['macos', 'linux', 'cron', 'windows']

export interface ScheduleJob { name: 'dev' | 'release' | 'backup'; everyMin?: number; daily?: { hour: number; minute: number } }
export const DEFAULT_JOBS: ScheduleJob[] = [
  { name: 'dev', everyMin: 10 },
  { name: 'release', everyMin: 30 },
  { name: 'backup', daily: { hour: 3, minute: 30 } },
]

export interface ScheduleOptions {
  platform: SchedulePlatform
  /** 專案代號（排程名稱用） */
  key: string
  /** node 執行檔（預設跑這支的 node） */
  node: string
  /** 模組的 bin/ai-team-kit.mjs（建議用專案 node_modules 裡那份，升級跟著走） */
  kitBin: string
  /** 專案的設定檔（金鑰在裡面，不進 repo） */
  envFile: string
  /** 記錄放哪（預設 ~/.ai-team-kit/<代號>/logs） */
  logDir?: string
  jobs?: ScheduleJob[]
  labelPrefix?: string
  /** 註解、說明用什麼語言（預設 zh-TW） */
  locale?: Locale
}

export interface ScheduleOutput { files: { path: string; content: string }[]; install: string[]; uninstall: string[]; notes: string[] }

export function detectPlatform(p: NodeJS.Platform = process.platform): SchedulePlatform {
  return p === 'darwin' ? 'macos' : p === 'win32' ? 'windows' : 'linux'
}

const KEY_RE = /^[a-z][a-z0-9-]{1,38}$/
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
/** systemd 的參數：有空白或特殊字就包雙引號 */
const sd = (s: string) => (/[\s"'\\$%]/.test(s) ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"` : s)
const winQ = (s: string) => `"${s.replace(/"/g, '')}"`

function envVars(o: ScheduleOptions): Record<string, string> {
  return { KIT_DEV_ENV: o.envFile, KIT_RELEASE_ENV: o.envFile, KIT_BACKUP_ENV: o.envFile }
}

export function scheduleFiles(o: ScheduleOptions): ScheduleOutput {
  const t = tr(SCHEDULE, o.locale ?? 'zh-TW')
  if (!KEY_RE.test(o.key)) throw new Error(t('keyBad', { key: o.key }))
  for (const [k, v] of Object.entries({ node: o.node, kitBin: o.kitBin, envFile: o.envFile })) {
    if (!v || /[\r\n]/.test(v)) throw new Error(t('fieldBad', { k }))
  }
  const jobs = o.jobs ?? DEFAULT_JOBS
  const prefix = o.labelPrefix ?? 'local.aiteam'
  const logDir = o.logDir ?? join(homedir(), '.ai-team-kit', o.key, 'logs')
  const env = envVars(o)
  const files: ScheduleOutput['files'] = []
  const install: string[] = []
  const uninstall: string[] = []
  const notes: string[] = []
  const argv = (j: ScheduleJob) => [o.node, o.kitBin, 'worker', j.name]

  if (o.platform === 'macos') {
    for (const j of jobs) {
      const label = `${prefix}.${o.key}.${j.name}`
      const when = j.daily
        ? `<key>StartCalendarInterval</key><dict><key>Hour</key><integer>${j.daily.hour}</integer><key>Minute</key><integer>${j.daily.minute}</integer></dict>`
        : `<key>StartInterval</key><integer>${(j.everyMin ?? 10) * 60}</integer>`
      files.push({
        path: `${label}.plist`,
        content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>${argv(j).map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>EnvironmentVariables</key>
  <dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join('')}</dict>
  ${when}
  <key>StandardOutPath</key><string>${xml(join(logDir, `${j.name}.out.log`))}</string>
  <key>StandardErrorPath</key><string>${xml(join(logDir, `${j.name}.err.log`))}</string>
  <key>RunAtLoad</key><false/>
</dict>
</plist>
`,
      })
      install.push(`cp ${sh(`${label}.plist`)} ~/Library/LaunchAgents/ && launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/${label}.plist`)
      uninstall.push(`launchctl bootout gui/$(id -u)/${label}; rm -f ~/Library/LaunchAgents/${label}.plist`)
    }
    install.unshift(`mkdir -p ${sh(logDir)}`)
  } else if (o.platform === 'linux') {
    for (const j of jobs) {
      const unit = `aiteam-${o.key}-${j.name}`
      files.push({
        path: `${unit}.service`,
        content: `[Unit]
Description=${t('unit', { key: o.key, job: j.name })}

[Service]
Type=oneshot
${Object.entries(env).map(([k, v]) => `Environment=${sd(`${k}=${v}`)}`).join('\n')}
ExecStart=${argv(j).map(sd).join(' ')}
`,
      })
      files.push({
        path: `${unit}.timer`,
        content: `[Unit]
Description=${t('timer', { key: o.key, job: j.name })}

[Timer]
${j.daily ? `OnCalendar=*-*-* ${String(j.daily.hour).padStart(2, '0')}:${String(j.daily.minute).padStart(2, '0')}:00\nPersistent=true` : `OnBootSec=2min\nOnUnitActiveSec=${j.everyMin ?? 10}min`}

[Install]
WantedBy=timers.target
`,
      })
      install.push(`systemctl --user enable --now ${unit}.timer`)
      uninstall.push(`systemctl --user disable --now ${unit}.timer; rm -f ~/.config/systemd/user/${unit}.service ~/.config/systemd/user/${unit}.timer`)
    }
    install.unshift('mkdir -p ~/.config/systemd/user && cp aiteam-*.service aiteam-*.timer ~/.config/systemd/user/ && systemctl --user daemon-reload')
    uninstall.push('systemctl --user daemon-reload')
    notes.push(t('linger'))
  } else if (o.platform === 'cron') {
    const envPrefix = Object.entries(env).map(([k, v]) => `${k}=${sh(v)}`).join(' ')
    const lines = jobs.map((j) => {
      const when = j.daily ? `${j.daily.minute} ${j.daily.hour} * * *` : `*/${j.everyMin ?? 10} * * * *`
      return `${when} ${envPrefix} ${argv(j).map(sh).join(' ')} >> ${sh(posix.join(logDir.replace(/\\/g, '/'), `${j.name}.log`))} 2>&1 # aiteam:${o.key}`
    })
    files.push({ path: 'crontab.txt', content: `${t('crontab', { key: o.key })}\n${lines.join('\n')}\n` })
    install.push(`mkdir -p ${sh(logDir)} && (crontab -l 2>/dev/null | grep -v 'aiteam:${o.key}'; grep -v '^#' crontab.txt) | crontab -`)
    uninstall.push(`crontab -l | grep -v 'aiteam:${o.key}' | crontab -`)
  } else {
    for (const j of jobs) {
      const name = `aiteam-${o.key}-${j.name}`
      files.push({
        path: `${name}.cmd`,
        content: [
          '@echo off',
          ...Object.entries(env).map(([k, v]) => `set "${k}=${v.replace(/"/g, '')}"`),
          `if not exist ${winQ(logDir)} mkdir ${winQ(logDir)}`,
          `${argv(j).map(winQ).join(' ')} >> ${winQ(`${logDir}\\${j.name}.log`)} 2>&1`,
          '',
        ].join('\r\n'),
      })
      const sched = j.daily ? `/SC DAILY /ST ${String(j.daily.hour).padStart(2, '0')}:${String(j.daily.minute).padStart(2, '0')}` : `/SC MINUTE /MO ${j.everyMin ?? 10}`
      install.push(`schtasks /Create /F /TN "aiteam\\${name}" ${sched} /TR "\\"%CD%\\${name}.cmd\\""`)
      uninstall.push(`schtasks /Delete /F /TN "aiteam\\${name}"`)
    }
    notes.push(t('winNoSandbox'))
    notes.push(t('winCmd'))
  }
  return { files, install, uninstall, notes }
}

export function writeSchedule(dir: string, out: ScheduleOutput, locale: Locale = 'zh-TW'): void {
  const t = tr(SCHEDULE, locale)
  mkdirSync(dir, { recursive: true })
  for (const f of out.files) writeFileSync(join(dir, f.path), f.content)
  writeFileSync(join(dir, 'INSTALL.txt'), `${t('installHead')}\n${out.install.map((l) => `  ${l}`).join('\n')}\n\n${t('uninstallHead')}\n${out.uninstall.map((l) => `  ${l}`).join('\n')}\n${out.notes.length ? `\n${t('notesHead')}\n${out.notes.map((l) => `  - ${l}`).join('\n')}\n` : ''}`)
}
