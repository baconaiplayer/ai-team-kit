/**
 * 網站固定上線日＋自動推版工人（原本 templates/worker/release/run.sh＋commits.mjs，改成純 Node，各平台都能跑）。
 * 排程每 30 分鐘叫一次 `npx ai-team-kit worker release [auto|release|makeup|hotfix|prd] [--dry]`。
 * 規則在模組 release/rules.ts；判斷 API＝專案的 /api/cron/site-release（createSiteRelease）；這支只做 git、改動風險、推、部署接頭、回報。
 *
 * 階段（auto 照時間挑）：
 *   release 上線日：plan → 推正式分支（全條或前半段）
 *   makeup  被自動退版後 24～48 小時內補上線
 *   hotfix  不在排程的 low 小修隨時、問題修正在離峰；一天有上限
 *   prd     每天一次：PRD 開發路線照排程重寫、commit
 * 推完：KIT_RELEASE_DEPLOY_HOOK 有設就跑它（給它 sha；印 JSON 陣列）。
 *
 * 改動風險用模組自己的規則（release/risk.ts），專案規則從正式分支那個 commit 取，AI 改工作目錄的規則檔沒用。
 * 設定（環境變數或 KIT_RELEASE_ENV 指的設定檔）：KIT_RELEASE_REPO（必填）、KIT_API_BASE、KIT_CRON_SECRET、KIT_RELEASE_DIR、
 *   KIT_DEV_BRANCH（dev）、KIT_MAIN_BRANCH（main）、KIT_TRAILER_PREFIX（Team）、KIT_RELEASE_DEPLOY_HOOK、KIT_PRD_PATH（docs/spec/prd.html）
 * 禁止：git add -A／clean／reset／切分支／改雲端設定。commit 一律明確路徑。
 */
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { changeRisk } from '../release/risk'
import { acquireLock, changedPaths, cleanEnv, git, loadConfig, runProcess, type Env } from './common'
import { tr } from '../i18n'
import { M, workerLocale } from './messages'

export type ReleasePhase = 'auto' | 'release' | 'makeup' | 'hotfix' | 'prd'

export interface RelCommitOut { sha: string; title: string; files: string[]; risk: 'high' | 'low'; reasons: string[]; taskIds: string[]; release: boolean }

/** <base>..<head> 每個 commit（舊的在前）：檔案、風險、任務標記 */
export async function listCommits(repo: string, base: string, head: string, env: Env, prefix = 'Team'): Promise<RelCommitOut[]> {
  const p = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let rules = ''
  try { rules = await git(repo, ['show', `${base}:change-risk.rules`], env) } catch { rules = '' }
  const shas = (await git(repo, ['rev-list', '--reverse', '--no-merges', `${base}..${head}`], env)).split('\n').filter(Boolean)
  const out: RelCommitOut[] = []
  for (const sha of shas) {
    const msg = await git(repo, ['show', '-s', '--format=%B', sha], env)
    const files = (await git(repo, ['-c', 'core.quotepath=false', 'show', '--name-only', '--format=', sha], env)).split('\n').filter(Boolean)
    const r = changeRisk(files, rules, workerLocale(env))
    out.push({
      sha, title: msg.split('\n')[0].slice(0, 200), files, risk: files.length ? r.risk : 'low', reasons: files.length ? r.reasons : [],
      taskIds: [...msg.matchAll(new RegExp(`^${p}-Task:\\s*([0-9a-f-]{36})\\s*$`, 'gim'))].map((m) => m[1].toLowerCase()),
      release: new RegExp(`^${p}-Release:`, 'im').test(msg),
    })
  }
  return out
}

export async function runReleaseOnce(o: { env?: Env; phase?: ReleasePhase; dry?: boolean; fetch?: typeof fetch; log?: (s: string) => void; now?: () => Date } = {}): Promise<{ outcome: string; detail?: string }> {
  const env = loadConfig(o.env ?? process.env, 'KIT_RELEASE_ENV')
  const phase = o.phase ?? 'auto'
  const t = tr(M, workerLocale(env))
  const dry = !!o.dry
  const relDir = env.KIT_RELEASE_DIR || join(homedir(), '.ai-team-kit', 'release')
  mkdirSync(join(relDir, 'logs'), { recursive: true })
  mkdirSync(join(relDir, 'state'), { recursive: true })
  const now = o.now ?? (() => new Date())
  const logFile = join(relDir, 'logs', `release-${now().toISOString().slice(0, 10).replace(/-/g, '')}.log`)
  const log = (s: string) => { o.log?.(s); if (!dry) try { appendFileSync(logFile, `${s}\n`) } catch { /* 不影響 */ } }
  log(`== ${now().toISOString()} ${phase}${dry ? ' (dry)' : ''}`)

  const repo = env.KIT_RELEASE_REPO
  if (!repo) { log(t('needRelRepo')); return { outcome: 'error' } }
  if (!env.KIT_API_BASE || !env.KIT_CRON_SECRET) { log(t('needApi')); return { outcome: 'error' } }
  const DEV = env.KIT_DEV_BRANCH || 'dev'
  const MAIN = env.KIT_MAIN_BRANCH || 'main'
  const PREFIX = env.KIT_TRAILER_PREFIX || 'Team'
  const PRD = env.KIT_PRD_PATH || 'docs/spec/prd.html'

  if (existsSync(join(relDir, 'PAUSE'))) { log(t('paused', { s: join(relDir, 'PAUSE') })); return { outcome: 'paused' } }
  const release = acquireLock(relDir, 90 * 60_000)
  if (!release) { log(t('locked')); return { outcome: 'locked' } }
  const f = o.fetch ?? fetch
  const api = async (body: Record<string, unknown>) => {
    const r = await f(`${env.KIT_API_BASE!.replace(/\/+$/, '')}/api/cron/site-release`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': env.KIT_CRON_SECRET! }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })
    if (!r.ok) throw new Error(`site-release ${r.status}`)
    return (await r.json()) as Record<string, unknown>
  }
  const today = now().toISOString().slice(0, 10)
  const stampFile = (k: string) => join(relDir, 'state', `${k}-${today}`)
  const stamped = (k: string) => existsSync(stampFile(k))
  const mark = (k: string) => { if (!dry) writeFileSync(stampFile(k), '') }

  try {
    if ((await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], env)).trim() !== DEV) { log(t('notOnBranch', { s: DEV })); return { outcome: 'wrong_branch' } }
    try { await git(repo, ['fetch', '-q', 'origin'], env, { network: true }) } catch (e) { log(t('fetchFailed', { s: (e as Error).message })); return { outcome: 'error' } }
    let status: Record<string, unknown>
    try { status = await api({ action: 'status' }) } catch { log(t('statusUnreachable')); return { outcome: 'error' } }
    const releaseNow = status.releaseDayNow as string | null

    const doPush = async (mode: 'release' | 'makeup' | 'hotfix'): Promise<boolean> => {
      const commits = await listCommits(repo, `origin/${MAIN}`, `origin/${DEV}`, env, PREFIX)
      const p = await api({ action: 'plan', mode, commits })
      const plan = (p.plan ?? {}) as { blocked?: string[]; include?: unknown[]; defer?: unknown[]; toSchedule?: unknown[]; pushedHigh?: unknown[]; push?: { sha: string; full?: boolean } | null }
      log(t('plan', { blocked: JSON.stringify(plan.blocked ?? []), include: JSON.stringify(plan.include ?? []), defer: JSON.stringify(plan.defer ?? []) }))
      if (dry) { log(t('dryPush', { sha: plan.push ? plan.push.sha : null })); return true }
      let pushed = ''
      let err = ''
      let deployed: unknown = []
      if (plan.push) {
        try {
          if (plan.push.full) { await git(repo, ['push', '-q', 'origin', `origin/${DEV}:refs/heads/${MAIN}`], env, { network: true }); pushed = (await git(repo, ['rev-parse', `origin/${DEV}`], env)).trim() }
          else { if (!/^[0-9a-f]{7,40}$/i.test(plan.push.sha)) throw new Error(t('badSha', { s: plan.push.sha })); await git(repo, ['push', '-q', 'origin', `${plan.push.sha}:refs/heads/${MAIN}`], env, { network: true }); pushed = plan.push.sha }
        } catch (e) { err = t('pushFailed', { branch: MAIN, s: (e as Error).message }) }
        if (pushed && env.KIT_RELEASE_DEPLOY_HOOK) {
          const h = await runProcess(env.KIT_RELEASE_DEPLOY_HOOK, [pushed], { cwd: repo, env: cleanEnv(env), timeoutMs: 30 * 60_000 })
          try { deployed = JSON.parse(h.stdout || '[]') } catch { deployed = [] }
        }
      }
      await api({ action: 'report', mode: (p.mode as string) ?? mode, releaseDate: p.releaseDate ?? null, pushedSha: pushed || null, include: plan.include ?? [], defer: plan.defer ?? [], toSchedule: plan.toSchedule ?? [], high: plan.pushedHigh ?? [], deployed, error: err || null })
        .catch(() => log(t('reportFailedRel')))
      if (err) log(err)
      return !!pushed || !plan.push
    }

    const doPrd = async (): Promise<boolean> => {
      const file = join(repo, PRD)
      if (!existsSync(file)) { log(t('noPrd', { s: PRD })); return true }
      if ((await changedPaths(repo, env, [PRD])).size) { log(t('prdDirty')); return true }
      const r = await api({ action: 'prd', html: readFileSync(file, 'utf8') })
      const html = typeof r.html === 'string' ? r.html : ''
      if (!html) return true
      if (dry) { log(t('dryPrd')); return true }
      writeFileSync(file, html)
      if (!(await changedPaths(repo, env, [PRD])).size) { log(t('prdSame')); return true }
      const msgFile = join(relDir, 'state', 'prd.msg')
      writeFileSync(msgFile, `${t('prdCommitMsg')}\n\n${PREFIX}-Release: prd\n`)
      await git(repo, ['commit', '--no-verify', '-q', '-F', msgFile, '--', PRD], env)
      log(t('prdCommitted'))
      return true
    }

    if (phase === 'release' || phase === 'makeup' || phase === 'hotfix') return { outcome: (await doPush(phase)) ? 'ok' : 'failed' }
    if (phase === 'prd') return { outcome: (await doPrd()) ? 'ok' : 'failed' }
    if (releaseNow && !stamped('release')) { if (await doPush('release')) mark('release'); return { outcome: 'release' } }
    if (!stamped('prd')) { if (await doPrd()) mark('prd') }
    if (status.mode === 'makeup') { await doPush('makeup'); return { outcome: 'makeup' } }
    if (!releaseNow) await doPush('hotfix')
    return { outcome: 'hotfix' }
  } catch (e) {
    log(t('error', { s: (e as Error).message }))
    return { outcome: 'error', detail: (e as Error).message }
  } finally {
    release()
  }
}
