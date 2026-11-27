/**
 * office-hub 指令（bin/office-hub.mjs 用 tsx 跑這支）。設定一律從環境變數（工作主機上放 ~/.ai-team-kit/hub.env，不進 repo）：
 *
 *   HUB_DATABASE_URL   hub 自己的資料庫（工作主機本機 Postgres／本機 Supabase）；試跑可設 HUB_STORE=memory
 *   HUB_SECRET         主金鑰（≥32 字）：加密各專案樓層金鑰、IP 雜湊
 *   HUB_SERVICE_KEY    專案登記用（init 帶）
 *   HUB_CLIENT_KEY     辦公室伺服器的用戶端金鑰（選填）
 *   HUB_PORT=8787  HUB_HOST=127.0.0.1（只聽本機，對外靠 Cloudflare Tunnel）  HUB_PUBLIC_URL  HUB_TRUST_PROXY=cloudflare|none
 *
 *   office-hub setup [--hostname …] [--apply]  產設定檔、常駐服務（macOS／Linux／Windows）、Tunnel 設定（只產檔、不載入）
 *   office-hub serve                         啟動（常駐服務跑這個；HUB_ENV_FILE 指的設定檔會自己讀）
 *   office-hub migrate [--dry]               套 migrations/hub/
 *   office-hub bootstrap <帳號> [暱稱]        第一位超管（只有在一個超管都沒有時能用），印一次性設定連結
 *   office-hub setup-link <帳號>              重發一次性設定連結
 *   office-hub import-read <設定檔> <輸出檔>   從原本的專案只讀樓層與帳號 → 匯入檔（不寫來源任何東西）
 *   office-hub import <匯入檔> [--apply]       匯入 hub（預設乾跑）；印每人的一次性連結
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnvFile } from '../core/worker/common'
import { hubSetup } from './setup'
import pg from 'pg'
import { createHub, type Hub } from './service'
import { startHubServer } from './http'
import { MemoryHubStore } from './store/memory'
import { PgHubStore, applyHubMigrations, listHubMigrations } from './store/pg'
import { applyImport, buildImportFile, readSource, type ImportConfig, type ImportFile } from './importer'
import type { HubStore } from './store/types'
import { getLocale, normalizeLocale, tr } from '../core/i18n'
import { HUB_CLI, hubErrorText } from './messages'

/** 指令列語言：HUB_LANG → getLocale()（--lang／AITEAM_LANG／系統 LANG） */
const cliLocale = (env: NodeJS.ProcessEnv) => normalizeLocale(env.HUB_LANG) ?? getLocale(env)

function storeFrom(env: NodeJS.ProcessEnv): HubStore {
  if (env.HUB_STORE === 'memory') return new MemoryHubStore()
  if (!env.HUB_DATABASE_URL) throw new Error(tr(HUB_CLI, cliLocale(env))('needDbUrl'))
  return new PgHubStore({ connectionString: env.HUB_DATABASE_URL, schema: env.HUB_SCHEMA || 'hub' })
}
export function hubFrom(env: NodeJS.ProcessEnv, store = storeFrom(env)): Hub {
  if (!env.HUB_SECRET) throw new Error(tr(HUB_CLI, cliLocale(env))('needSecret'))
  return createHub({ store, secret: env.HUB_SECRET, publicUrl: env.HUB_PUBLIC_URL, sessionHours: Number(env.HUB_SESSION_HOURS || 12) })
}

export async function main(argv0: string[], baseEnv = process.env): Promise<number> {
  // --lang zh-TW|en：指令列輸出的語言（也可設 HUB_LANG）
  const li = argv0.indexOf('--lang')
  const argv = li >= 0 ? argv0.filter((_, i) => i !== li && i !== li + 1) : argv0
  if (li >= 0 && normalizeLocale(argv0[li + 1])) baseEnv = { ...baseEnv, HUB_LANG: normalizeLocale(argv0[li + 1])! }
  const [cmd, ...rest] = argv
  // HUB_ENV_FILE 有設就讀進來（只讀不執行，服務檔不必 source 設定檔）；環境變數本身優先
  const envFile = baseEnv.HUB_ENV_FILE
  const env: NodeJS.ProcessEnv = envFile && existsSync(envFile) && cmd !== 'setup' ? { ...parseEnvFile(readFileSync(envFile, 'utf8')), ...baseEnv } : baseEnv
  const out = (s: string) => process.stdout.write(`${s}\n`)
  const loc = cliLocale(env)
  const t = tr(HUB_CLI, loc)
  const sep = loc === 'en' ? ', ' : '、'
  switch (cmd) {
    case 'serve': {
      if (!env.HUB_SERVICE_KEY || env.HUB_SERVICE_KEY.length < 24) throw new Error(t('needServiceKey'))
      const hub = hubFrom(env)
      const port = Number(env.HUB_PORT || 8787), host = env.HUB_HOST || '127.0.0.1'
      await startHubServer({ hub, serviceKey: env.HUB_SERVICE_KEY, clientKey: env.HUB_CLIENT_KEY, trustProxy: env.HUB_TRUST_PROXY === 'none' ? 'none' : 'cloudflare', locale: normalizeLocale(env.HUB_LANG) ?? normalizeLocale(env.AITEAM_LANG) ?? undefined, secureCookie: (env.HUB_PUBLIC_URL ?? '').startsWith('https://'), port, host })
      out(t('started', { url: `http://${host}:${port}` }))
      return await new Promise<number>(() => {}) // 常駐
    }
    case 'migrate': {
      if (!env.HUB_DATABASE_URL) throw new Error(t('needDb'))
      const client = new pg.Client({ connectionString: env.HUB_DATABASE_URL })
      await client.connect()
      try {
        if (rest.includes('--dry')) { out(t('migDry', { n: listHubMigrations().length, list: listHubMigrations().map((m) => m.file).join(sep) })); return 0 }
        const applied = await applyHubMigrations(client, env.HUB_SCHEMA || 'hub')
        out(t('migRan', { list: applied.join(sep) }))
        return 0
      } finally { await client.end() }
    }
    case 'bootstrap': {
      const [username, nickname] = rest
      if (!username) throw new Error(t('usageBootstrap'))
      const hub = hubFrom(env)
      if ((await hub.store.listAccounts()).some((a) => a.is_super)) throw new Error(t('superExists'))
      const a = await hub.store.insertAccount({ username: username.toLowerCase(), nickname: nickname ?? null, password_hash: null, is_super: true, status: 'active', source: 'manual' })
      const s = await hub.createSetupLink(a.id, 'system:bootstrap')
      out(t('firstSuper', { u: a.username }))
      out(t('setupLinkOnce', { url: s.url ?? `<HUB_PUBLIC_URL>/setup?t=${s.token}` }))
      return 0
    }
    case 'setup-link': {
      const hub = hubFrom(env)
      const a = await hub.store.getAccountByUsername(String(rest[0] ?? '').toLowerCase())
      if (!a) throw new Error(hubErrorText('找不到這個帳號', loc))
      const s = await hub.createSetupLink(a.id, 'system:cli')
      out(s.url ?? `<HUB_PUBLIC_URL>/setup?t=${s.token}`)
      return 0
    }
    case 'import-read': {
      const [cfgPath, outPath] = rest
      if (!cfgPath || !outPath) throw new Error(t('usageImportRead'))
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as ImportConfig
      const file = buildImportFile(await readSource(cfg, env), cfg, env, new Date(), loc)
      writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
      out(t('importFile', { f: outPath, floors: file.floors.length, projects: file.projects.length, accounts: file.accounts.length }))
      for (const n of file.notes) out(`  ${t('note', { s: n })}`)
      return 0
    }
    case 'import': {
      const file = JSON.parse(readFileSync(String(rest[0]), 'utf8')) as ImportFile
      if (!rest.includes('--apply')) {
        out(t('dryRun', { floors: file.floors.map((f) => `${f.floor_no}F ${f.key}`).join(sep), accounts: file.accounts.map((a) => a.username + (a.is_super ? t('superTag') : '')).join(sep), deciders: Object.entries(file.deciders).map(([k, v]) => `${k}:${v.join('/')}`).join(loc === 'en' ? '; ' : '；') || t('none') }))
        out(t('applyHint'))
        return 0
      }
      const r = await applyImport(hubFrom(env), file, 'system:import', loc)
      out(t('imported', { projects: r.projects.join(sep) || t('none'), floors: r.floors.join(sep) || t('none') }))
      for (const s of r.skipped) out(`  ${t('skipped', { s })}`)
      for (const a of r.accounts) out(`  ${t('accountLink', { u: a.username, url: a.setup_url ?? `<HUB_PUBLIC_URL>/setup?t=${a.setup_token}`, at: a.expires_at })}`)
      for (const [k, s] of Object.entries(r.floor_secrets)) out(`  ${t('floorSecret', { k, s })}`)
      return 0
    }
    case 'setup': {
      const flag = (n: string) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : undefined }
      const r = hubSetup({ hostname: flag('hostname'), tunnelId: flag('tunnel-id'), platform: flag('platform') as 'macos' | 'linux' | 'windows' | undefined, stateDir: baseEnv.KIT_STATE_DIR, apply: rest.includes('--apply'), locale: loc })
      out(t('setupHead', { apply: rest.includes('--apply') }))
      for (const f of r.files) out(`  ${f}`)
      for (const n of r.notes) out(`  ${n}`)
      out(t('setupNext'))
      for (const l of r.install) out(`  ${l}`)
      return 0
    }
    default:
      out(t('usage'))
      return cmd ? 1 : 0
  }
}

const isMain = process.argv[1] && /packages[\\/]hub[\\/]cli\.ts$/.test(process.argv[1])
if (isMain) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { { const l = cliLocale(process.env); process.stderr.write(`${tr(HUB_CLI, l)('error', { m: hubErrorText((e as Error).message, l) })}\n`) }; process.exit(1) })
