/**
 * npx ai-team-kit <指令>（bin/ai-team-kit.mjs 用 tsx 跑這支）。在專案目錄下執行。
 *
 *   init [資料夾] --name …     在這個資料夾裝好 AI 團隊（空的＝開新專案、有東西＝加進去；只建檔、不連外）
 *   migrate [--dry]            照 migrations/aiteam/ 套到 AITEAM_DATABASE_URL（schema 照 aiteam.config.ts），登記 _kit_migrations
 *   verify                     在一個交易裡全部跑一遍再 ROLLBACK（驗證用，不留東西）
 *   doctor                     健康檢查，一項一行、紅燈附修法；有紅燈 exit 1
 *   export-team [檔案]         匯出團隊設定（不含記憶、決定、金鑰與資料）
 *   import-team <檔案>         匯入團隊設定（只動已經有的員工）
 *   agents-sync                職位說明書 → 資料庫（agents/）
 *   worker dev                 工作主機上的技術長本機開發跑一輪（排程每 10 分鐘叫一次；設定見 worker/dev.ts）
 *   worker release [階段]      網站自動上線跑一輪（auto｜release｜makeup｜hotfix｜prd，--dry 只看判斷）
 *   schedule [--platform …]    產背景排程設定檔（macos｜linux｜cron｜windows，預設看這台電腦；只產檔、不載入）
 *   worker backup              每天備份（程式＋資料庫）到 KIT_BACKUP_DIR（設定見 worker/backup.ts）
 * 資料庫連線只從環境變數 AITEAM_DATABASE_URL 來，不寫進任何檔案。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { createAgentCore } from '../agentCore/core'
import { agentsSync, loadRolesFromDir } from '../agentCore/agentsSync'
import type { ResolvedProject } from '../project'
import { KIT_PG_TYPES, PgStore } from '../store/pg'
import { applyMigrations, appliedMigrations, listMigrations, verifyMigrations } from '../store/migrate'
import { coreDutyJobs } from '../duty'
import { doctorText, runDoctor } from './doctor'
import { exportTeam, importTeam } from './team'
import { runDevOnce } from '../worker/dev'
import { runBackupOnce } from '../worker/backup'
import { runReleaseOnce, type ReleasePhase } from '../worker/release'
import { initCommand } from './init'
import { callServer, readServerInfo, serverInfoFile, stateDirOf } from '../server/control'
import { openLocalStore } from '../store/pglite'
import { teamCommand } from './team-commands'
import { getLocale, normalizeLocale, setLocale, tr, type Locale } from '../i18n'
import { MAIN, SEP } from './messages'
import { aiDetectText } from './aiDetect'
import { detectAi } from '../models/detect'
import { findBin } from '../worker/common'
import { SCHEDULE_PLATFORMS, detectPlatform, scheduleFiles, writeSchedule, type SchedulePlatform } from './schedule'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/** --name value 形式的參數 */
function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

async function loadProject(dir: string, locale: Locale = getLocale()): Promise<ResolvedProject> {
  const mod = (await import(pathToFileURL(join(dir, 'aiteam.config.ts')).href)) as { default: ResolvedProject }
  if (!mod.default?.key) throw new Error(tr(MAIN, locale)('noDefault'))
  return mod.default
}

export async function main(argv0: string[], env = process.env, cwd = process.cwd()): Promise<number> {
  // --lang zh-TW|en（或環境變數 AITEAM_LANG）：指令列輸出的語言
  const li = argv0.indexOf('--lang')
  const argv = li >= 0 ? argv0.filter((_, i) => i !== li && i !== li + 1) : argv0
  if (li >= 0) setLocale(normalizeLocale(argv0[li + 1]))
  // 有專案的指令：明講的語言（--lang／AITEAM_LANG）優先，其次專案的 locale；沒有專案的指令看 getLocale()
  const explicit = (li >= 0 ? normalizeLocale(argv0[li + 1]) : null) ?? normalizeLocale(env.AITEAM_LANG)
  let loc: Locale = getLocale(env)
  let t = tr(MAIN, loc)
  const useProject = (p: ResolvedProject) => { loc = explicit ?? p.locale ?? loc; t = tr(MAIN, loc) }
  const [cmd, ...rest] = argv
  const url = env.AITEAM_DATABASE_URL
  const needDb = () => { if (!url) throw new Error(t('needDb')); return url }
  const out = (s: string) => process.stdout.write(`${s}\n`)
  switch (cmd) {
    case 'worker': {
      if (rest[0] === 'backup') return (await runBackupOnce({ env, log: out })).ok ? 0 : 1
      if (rest[0] === 'release') {
        const phase = (rest.find((a, i) => i > 0 && !a.startsWith('--')) ?? 'auto') as ReleasePhase
        if (!['auto', 'release', 'makeup', 'hotfix', 'prd'].includes(phase)) throw new Error(t('usageRelease'))
        return (await runReleaseOnce({ env, phase, dry: rest.includes('--dry'), log: out })).outcome === 'error' ? 1 : 0
      }
      if (rest[0] !== 'dev') throw new Error(t('usageWorker'))
      const r = await runDevOnce({ env, log: out })
      return r.outcome === 'error' ? 1 : 0
    }
    case 'update': case 'dashboard': case 'setup': case 'start': case 'stop': case 'status': case 'approvals': case 'approve': case 'reject': case 'revise': case 'ask': case 'asks': case 'telegram':
      return teamCommand(cmd, rest, cwd, env, out)
    case 'init':
      return initCommand(rest, cwd, out)
    case 'ai': {
      // ai-team-kit ai detect [--json] [--offline]：這台電腦能用什麼 AI、各難度會用哪個模型
      if (rest[0] !== 'detect') throw new Error(t('usageAi'))
      const r = await detectAi({ env, findBin: (n) => findBin(n, env, env[`${n.toUpperCase()}_BIN`]), offline: rest.includes('--offline') })
      if (rest.includes('--json')) out(JSON.stringify({ sources: r.sources, models: r.models, codingAgent: r.codingAgent }, null, 2))
      else out(aiDetectText(r, loc))
      return 0
    }
    case 'schedule': {
      // 產背景排程設定檔（只產檔、不載入）：ai-team-kit schedule [--platform macos|linux|cron|windows] [--key 代號] [--env-file 檔] [--kit-bin 檔] [--out 資料夾]
      const platform = (flag(rest, 'platform') ?? 'auto') === 'auto' ? detectPlatform() : (flag(rest, 'platform') as SchedulePlatform)
      if (!SCHEDULE_PLATFORMS.includes(platform)) throw new Error(t('platformBad', { list: SCHEDULE_PLATFORMS.join(loc === 'en' ? ', ' : '／') }))
      let key = flag(rest, 'key')
      if (!key) { try { key = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).name } catch { key = undefined } }
      if (!key) throw new Error(t('needKey'))
      const here = dirname(fileURLToPath(import.meta.url))
      const kitBin = flag(rest, 'kit-bin') ?? resolve(here, '..', '..', '..', 'bin', 'ai-team-kit.mjs')
      const envFile = flag(rest, 'env-file') ?? join(homedir(), '.ai-team-kit', key, 'env')
      const dir = resolve(cwd, flag(rest, 'out') ?? join('worker', 'schedule', platform))
      const o = scheduleFiles({ platform, key, node: flag(rest, 'node') ?? process.execPath, kitBin, envFile, locale: loc })
      writeSchedule(dir, o, loc)
      out(t('scheduleDone', { dir, platform }))
      for (const l of o.install) out(`  ${l}`)
      for (const n of o.notes) out(`  ${t('note', { s: n })}`)
      return 0
    }
    case 'migrate':
    case 'verify': {
      const project = await loadProject(cwd, loc)
      useProject(project)
      if (!url) { out(t('migrateLocal')); return 0 }
      const client = new pg.Client({ connectionString: needDb(), types: KIT_PG_TYPES })
      await client.connect()
      try {
        if (cmd === 'verify') {
          const r = await verifyMigrations(client, project.schema)
          out(t('verified', { n: r.files.length, t: r.tables }))
          return 0
        }
        if (rest.includes('--dry')) {
          const have = await appliedMigrations(client, project.schema)
          const todo = listMigrations().filter((m) => !have[m.file]).map((m) => m.file)
          out(todo.length ? t('notRun', { list: todo.join(SEP[loc]) }) : t('allRun'))
          return 0
        }
        const r = await applyMigrations({ client, schema: project.schema })
        out(t('applied', { list: r.applied.join(SEP[loc]), skipped: r.skipped.length }))
        return 0
      } finally {
        await client.end()
      }
    }
    case 'doctor':
    case 'export-team':
    case 'import-team':
    case 'agents-sync': {
      const project = await loadProject(cwd, loc)
      useProject(project)
      const roles = await loadRolesFromDir(join(cwd, 'agents'))
      // 沒設 AITEAM_DATABASE_URL＝用內建資料庫。團隊上班中（內建資料庫被它開著）：doctor 問它，其他的請先下班
      let store: PgStore
      if (url) store = new PgStore({ connectionString: url, schema: project.schema })
      else {
        const sdir = stateDirOf(project.key, env)
        const info = readServerInfo(serverInfoFile(sdir))
        if (info) {
          if (cmd === 'doctor') { const r = await callServer<{ ok: boolean; text: string }>(info, '/api/doctor'); out(r.text); return r.ok ? 0 : 1 }
          out(t('stopFirst'))
          return 1
        }
        store = (await openLocalStore({ dir: env.AITEAM_LOCAL_DB ?? join(sdir, 'db'), schema: project.schema })).store
      }
      try {
        const core = createAgentCore({ project, store })
        for (const r of roles) core.defineRole(r)
        if (cmd === 'agents-sync') {
          const rep = await agentsSync({ store, project, roles })
          out(t('synced', { n: rep.roles, list: rep.flagsInserted.join(SEP[loc]) }))
          return 0
        }
        if (cmd === 'doctor') {
          const c = await store.pool.connect()
          const applied = await appliedMigrations(c, project.schema).finally(() => c.release())
          let managed: Record<string, string> | undefined
          try { managed = JSON.parse(readFileSync(join(cwd, '.ai-team-kit', 'lock.json'), 'utf8')).managed } catch { managed = undefined }
          const r = await runDoctor({ store, project: { ...project, locale: loc }, roles, applied, env, projectDir: cwd, managed, duty: coreDutyJobs(loc).filter((j) => roles.some((x) => x.id === j.owner)) })
          out(doctorText(r, loc))
          return r.ok ? 0 : 1
        }
        if (cmd === 'export-team') {
          const data = await exportTeam(core)
          const file = rest[0] ?? `team-${project.key}.json`
          writeFileSync(resolve(cwd, file), JSON.stringify(data, null, 2))
          out(t('exported', { file, roles: data.roles.length, flags: data.flags.length }))
          return 0
        }
        if (!rest[0]) throw new Error(t('needImportFile'))
        const r = await importTeam(core, JSON.parse(readFileSync(resolve(cwd, rest[0]), 'utf8')), 'import-team')
        out(t('imported', { flags: r.flags, overrides: r.overrides, kpi: r.kpi, skipped: r.skipped.join(SEP[loc]) }))
        return 0
      } finally {
        await store.close()
      }
    }
    default:
      out(t('help'))
      return cmd && cmd !== 'help' && cmd !== '--help' ? 1 : 0
  }
}
