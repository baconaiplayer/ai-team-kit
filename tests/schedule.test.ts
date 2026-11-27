/**
 * 工作主機的背景排程：四種平台都產得出來、路徑有空白也對、金鑰不寫進排程檔、只產檔不載入。
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detectPlatform, scheduleFiles, writeSchedule } from '../packages/core/cli/schedule'

const base = { key: 'cafe-demo', node: '/usr/local/bin/node', kitBin: '/Users/me/My Projects/cafe-demo/node_modules/@baconaiplayer/ai-team-kit/bin/ai-team-kit.mjs', envFile: '/Users/me/.ai-team-kit/cafe-demo/env', logDir: '/tmp/kit logs' }

describe('scheduleFiles', () => {
  it('macOS：三支 launchd、每 10／30 分鐘與每天 03:30、設定檔用環境變數帶、路徑跳脫', () => {
    const o = scheduleFiles({ ...base, platform: 'macos' })
    expect(o.files.map((f) => f.path).sort()).toEqual(['local.aiteam.cafe-demo.backup.plist', 'local.aiteam.cafe-demo.dev.plist', 'local.aiteam.cafe-demo.release.plist'])
    const dev = o.files.find((f) => f.path.endsWith('dev.plist'))!.content
    expect(dev).toContain('<integer>600</integer>')
    expect(dev).toContain('<string>/Users/me/My Projects/cafe-demo/node_modules/@baconaiplayer/ai-team-kit/bin/ai-team-kit.mjs</string><string>worker</string><string>dev</string>')
    expect(dev).toContain('<key>KIT_DEV_ENV</key><string>/Users/me/.ai-team-kit/cafe-demo/env</string>')
    expect(o.files.find((f) => f.path.endsWith('backup.plist'))!.content).toContain('<key>Hour</key><integer>3</integer><key>Minute</key><integer>30</integer>')
    expect(o.install.join('\n')).toMatch(/launchctl bootstrap/)
    if (process.platform === 'darwin') {
      const dir = mkdtempSync(join(tmpdir(), 'kit-sched-'))
      writeSchedule(dir, o)
      for (const f of readdirSync(dir).filter((x) => x.endsWith('.plist'))) expect(spawnSync('plutil', ['-lint', join(dir, f)]).status, f).toBe(0)
    }
  })

  it('Linux systemd：service＋timer、路徑有空白包引號、提醒 linger', () => {
    const o = scheduleFiles({ ...base, platform: 'linux' })
    expect(o.files.map((f) => f.path).sort()).toEqual(['aiteam-cafe-demo-backup.service', 'aiteam-cafe-demo-backup.timer', 'aiteam-cafe-demo-dev.service', 'aiteam-cafe-demo-dev.timer', 'aiteam-cafe-demo-release.service', 'aiteam-cafe-demo-release.timer'])
    expect(o.files.find((f) => f.path === 'aiteam-cafe-demo-dev.service')!.content).toContain('ExecStart=/usr/local/bin/node "/Users/me/My Projects/cafe-demo/node_modules/@baconaiplayer/ai-team-kit/bin/ai-team-kit.mjs" worker dev')
    expect(o.files.find((f) => f.path === 'aiteam-cafe-demo-dev.timer')!.content).toContain('OnUnitActiveSec=10min')
    expect(o.files.find((f) => f.path === 'aiteam-cafe-demo-backup.timer')!.content).toContain('OnCalendar=*-*-* 03:30:00')
    expect(o.notes.join()).toMatch(/enable-linger/)
  })

  it('cron：一行一個工作、單引號跳脫、有標記方便移除', () => {
    const o = scheduleFiles({ ...base, platform: 'cron', envFile: "/home/o'neil/env" })
    const c = o.files[0].content
    expect(c).toContain("*/10 * * * * KIT_DEV_ENV='/home/o'\\''neil/env'")
    expect(c).toContain('30 3 * * *')
    expect(c.match(/# aiteam:cafe-demo/g)).toHaveLength(3)
    expect(o.uninstall[0]).toMatch(/grep -v 'aiteam:cafe-demo'/)
  })

  it('Windows：每個工作一支 .cmd＋schtasks、提醒沙箱要用 WSL2', () => {
    const o = scheduleFiles({ ...base, platform: 'windows', node: 'C:\\Program Files\\nodejs\\node.exe', envFile: 'C:\\Users\\me\\.ai-team-kit\\cafe-demo\\env', logDir: 'C:\\Users\\me\\logs' })
    const dev = o.files.find((f) => f.path === 'aiteam-cafe-demo-dev.cmd')!.content
    expect(dev).toContain('set "KIT_DEV_ENV=C:\\Users\\me\\.ai-team-kit\\cafe-demo\\env"')
    expect(dev).toContain('"C:\\Program Files\\nodejs\\node.exe"')
    expect(dev).toContain('\r\n')
    expect(o.install.join('\n')).toMatch(/schtasks \/Create \/F \/TN "aiteam\\aiteam-cafe-demo-dev" \/SC MINUTE \/MO 10/)
    expect(o.install.join('\n')).toMatch(/\/SC DAILY \/ST 03:30/)
    expect(o.notes.join()).toMatch(/WSL2/)
  })

  it('代號或路徑不合法就拒絕；金鑰不在排程檔；偵測平台', () => {
    expect(() => scheduleFiles({ ...base, platform: 'cron', key: 'Bad Key' })).toThrow(/代號/)
    expect(() => scheduleFiles({ ...base, platform: 'cron', envFile: 'a\nb' })).toThrow(/envFile/)
    for (const p of ['macos', 'linux', 'cron', 'windows'] as const) {
      for (const f of scheduleFiles({ ...base, platform: p }).files) expect(f.content).not.toMatch(/KIT_CRON_SECRET|DATABASE_URL/)
    }
    expect(detectPlatform('darwin')).toBe('macos')
    expect(detectPlatform('win32')).toBe('windows')
    expect(detectPlatform('linux')).toBe('linux')
  })

  it('writeSchedule 寫 INSTALL.txt（安裝、移除、注意）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kit-sched-'))
    writeSchedule(dir, scheduleFiles({ ...base, platform: 'linux' }))
    const txt = readFileSync(join(dir, 'INSTALL.txt'), 'utf8')
    expect(txt).toMatch(/安裝（要老闆說才裝/)
    expect(txt).toMatch(/systemctl --user enable --now aiteam-cafe-demo-dev.timer/)
    expect(txt).toMatch(/移除/)
  })
})
