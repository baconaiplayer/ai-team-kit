/**
 * 每天備份（原本 templates/worker/backup.sh，改成純 Node）：程式（git bundle，含完整歷史）＋資料庫（pg_dump，有裝才做）
 * 放到 KIT_BACKUP_DIR，保留 KIT_BACKUP_KEEP_DAYS 天（預設 30）。
 * KIT_BACKUP_DIR 可以是任何資料夾：外接硬碟、NAS，或雲端硬碟（Google Drive、Dropbox、OneDrive、iCloud）的同步資料夾。
 * 做完打 ai-local duty_run 回報（職責巡查看得到、停了會開單給系統監測）。
 * 設定：環境變數或 KIT_BACKUP_ENV／KIT_DEV_ENV 指的設定檔：KIT_BACKUP_DIR、KIT_DEV_REPO、AITEAM_DATABASE_URL、KIT_API_BASE、KIT_CRON_SECRET。
 */
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { aiLocalClient, cleanEnv, findBin, git, loadConfig, runProcess, type Env } from './common'
import { tr } from '../i18n'
import { M, workerLocale } from './messages'

export async function runBackupOnce(o: { env?: Env; fetch?: typeof fetch; log?: (s: string) => void; now?: Date } = {}): Promise<{ ok: boolean; files: number; error?: string }> {
  const base = o.env ?? process.env
  const env = loadConfig(base, base.KIT_BACKUP_ENV ? 'KIT_BACKUP_ENV' : 'KIT_DEV_ENV')
  const log = o.log ?? (() => undefined)
  const t = tr(M, workerLocale(env))
  const dest = env.KIT_BACKUP_DIR
  const repo = env.KIT_DEV_REPO
  if (!dest || !repo) { log(t('needBackup')); return { ok: false, files: 0, error: 'config' } }
  const api = env.KIT_API_BASE && env.KIT_CRON_SECRET ? aiLocalClient({ apiBase: env.KIT_API_BASE, secret: env.KIT_CRON_SECRET, fetch: o.fetch }) : null
  const report = async (ok: boolean, files: number, error?: string) => {
    await api?.({ action: 'duty_run', job: 'backup', ok, result: { files }, error: error ?? null }).catch(() => undefined)
    return { ok, files, error }
  }
  const day = (o.now ?? new Date()).toISOString().slice(0, 10).replace(/-/g, '')
  mkdirSync(dest, { recursive: true })
  let files = 0
  try {
    await git(repo, ['bundle', 'create', join(dest, `repo-${day}.bundle`), '--all'], env)
    files++
  } catch (e) {
    log(t('bundleFailedLog', { s: (e as Error).message }))
    return report(false, 0, t('bundleFailed'))
  }
  const pgDump = findBin('pg_dump', env, env.PG_DUMP_BIN)
  if (env.AITEAM_DATABASE_URL && pgDump) {
    const r = await runProcess(pgDump, ['-Fc', '-f', join(dest, `db-${day}.dump`), '-d', env.AITEAM_DATABASE_URL], { cwd: dest, env: cleanEnv(env), timeoutMs: 60 * 60_000 })
    if (r.code !== 0) { log(t('dumpFailedLog', { s: r.stderr.slice(-300) })); return report(false, files, t('dumpFailed')) }
    files++
  }
  const keepDays = Math.max(1, Number(env.KIT_BACKUP_KEEP_DAYS) || 30)
  const cutoff = (o.now ?? new Date()).getTime() - keepDays * 86_400_000
  for (const n of readdirSync(dest)) {
    if (!/^(repo-\d{8}\.bundle|db-\d{8}\.dump)$/.test(n)) continue
    const p = join(dest, n)
    if (statSync(p).mtimeMs < cutoff) unlinkSync(p)
  }
  log(t('backupDone', { n: files, dest }))
  return report(true, files)
}
