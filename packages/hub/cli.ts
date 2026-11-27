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

function storeFrom(env: NodeJS.ProcessEnv): HubStore {
  if (env.HUB_STORE === 'memory') return new MemoryHubStore()
  if (!env.HUB_DATABASE_URL) throw new Error('要設 HUB_DATABASE_URL（放工作主機的金鑰檔，不進 repo）；只想試跑設 HUB_STORE=memory')
  return new PgHubStore({ connectionString: env.HUB_DATABASE_URL, schema: env.HUB_SCHEMA || 'hub' })
}
export function hubFrom(env: NodeJS.ProcessEnv, store = storeFrom(env)): Hub {
  if (!env.HUB_SECRET) throw new Error('要設 HUB_SECRET（至少 32 字）')
  return createHub({ store, secret: env.HUB_SECRET, publicUrl: env.HUB_PUBLIC_URL, sessionHours: Number(env.HUB_SESSION_HOURS || 12) })
}

export async function main(argv: string[], baseEnv = process.env): Promise<number> {
  const [cmd, ...rest] = argv
  // HUB_ENV_FILE 有設就讀進來（只讀不執行，服務檔不必 source 設定檔）；環境變數本身優先
  const envFile = baseEnv.HUB_ENV_FILE
  const env: NodeJS.ProcessEnv = envFile && existsSync(envFile) && cmd !== 'setup' ? { ...parseEnvFile(readFileSync(envFile, 'utf8')), ...baseEnv } : baseEnv
  const out = (s: string) => process.stdout.write(`${s}\n`)
  switch (cmd) {
    case 'serve': {
      if (!env.HUB_SERVICE_KEY || env.HUB_SERVICE_KEY.length < 24) throw new Error('要設 HUB_SERVICE_KEY（至少 24 字）')
      const hub = hubFrom(env)
      const port = Number(env.HUB_PORT || 8787), host = env.HUB_HOST || '127.0.0.1'
      await startHubServer({ hub, serviceKey: env.HUB_SERVICE_KEY, clientKey: env.HUB_CLIENT_KEY, trustProxy: env.HUB_TRUST_PROXY === 'none' ? 'none' : 'cloudflare', secureCookie: (env.HUB_PUBLIC_URL ?? '').startsWith('https://'), port, host })
      out(`office-hub 啟動：http://${host}:${port}`)
      return await new Promise<number>(() => {}) // 常駐
    }
    case 'migrate': {
      if (!env.HUB_DATABASE_URL) throw new Error('要設 HUB_DATABASE_URL')
      const client = new pg.Client({ connectionString: env.HUB_DATABASE_URL })
      await client.connect()
      try {
        if (rest.includes('--dry')) { out(`有 ${listHubMigrations().length} 支：${listHubMigrations().map((m) => m.file).join('、')}`); return 0 }
        const applied = await applyHubMigrations(client, env.HUB_SCHEMA || 'hub')
        out(`跑了：${applied.join('、') || '（沒有新的）'}`)
        return 0
      } finally { await client.end() }
    }
    case 'bootstrap': {
      const [username, nickname] = rest
      if (!username) throw new Error('用法：office-hub bootstrap <帳號> [暱稱]')
      const hub = hubFrom(env)
      if ((await hub.store.listAccounts()).some((a) => a.is_super)) throw new Error('已經有超管了，請登入畫面新增帳號')
      const a = await hub.store.insertAccount({ username: username.toLowerCase(), nickname: nickname ?? null, password_hash: null, is_super: true, status: 'active', source: 'manual' })
      const s = await hub.createSetupLink(a.id, 'system:bootstrap')
      out(`第一位超管：${a.username}`)
      out(`一次性設定密碼連結（只顯示這一次）：${s.url ?? `<HUB_PUBLIC_URL>/setup?t=${s.token}`}`)
      return 0
    }
    case 'setup-link': {
      const hub = hubFrom(env)
      const a = await hub.store.getAccountByUsername(String(rest[0] ?? '').toLowerCase())
      if (!a) throw new Error('找不到這個帳號')
      const s = await hub.createSetupLink(a.id, 'system:cli')
      out(s.url ?? `<HUB_PUBLIC_URL>/setup?t=${s.token}`)
      return 0
    }
    case 'import-read': {
      const [cfgPath, outPath] = rest
      if (!cfgPath || !outPath) throw new Error('用法：office-hub import-read <設定檔> <輸出檔>')
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as ImportConfig
      const file = buildImportFile(await readSource(cfg, env), cfg, env)
      writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
      out(`匯入檔：${outPath}（樓層 ${file.floors.length}、專案 ${file.projects.length}、帳號 ${file.accounts.length}）`)
      for (const n of file.notes) out(`  注意：${n}`)
      return 0
    }
    case 'import': {
      const file = JSON.parse(readFileSync(String(rest[0]), 'utf8')) as ImportFile
      if (!rest.includes('--apply')) {
        out(`乾跑：樓層 ${file.floors.map((f) => `${f.floor_no}F ${f.key}`).join('、')}；帳號 ${file.accounts.map((a) => a.username + (a.is_super ? '（超管）' : '')).join('、')}；決定人 ${Object.entries(file.deciders).map(([k, v]) => `${k}:${v.join('/')}`).join('；') || '無'}`)
        out('加 --apply 才寫進 hub（帳號沒有密碼，每人一個一次性設定連結）')
        return 0
      }
      const r = await applyImport(hubFrom(env), file)
      out(`建了專案 ${r.projects.join('、') || '無'}、樓層 ${r.floors.join('、') || '無'}`)
      for (const s of r.skipped) out(`  略過：${s}`)
      for (const a of r.accounts) out(`  ${a.username}：${a.setup_url ?? `<HUB_PUBLIC_URL>/setup?t=${a.setup_token}`}（${a.expires_at} 前）`)
      for (const [k, s] of Object.entries(r.floor_secrets)) out(`  專案 ${k} 的樓層金鑰（只顯示這一次，放那個專案的金鑰檔 HUB_FLOOR_SECRET）：${s}`)
      return 0
    }
    case 'setup': {
      const flag = (n: string) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : undefined }
      const r = hubSetup({ hostname: flag('hostname'), tunnelId: flag('tunnel-id'), platform: flag('platform') as 'macos' | 'linux' | 'windows' | undefined, stateDir: baseEnv.KIT_STATE_DIR, apply: rest.includes('--apply') })
      out(`== office-hub 安裝準備${rest.includes('--apply') ? '（動手）' : '（乾跑，加 --apply 才寫）'} ==`)
      for (const f of r.files) out(`  ${f}`)
      for (const n of r.notes) out(`  ${n}`)
      out('接下來（要老闆說才裝）：')
      for (const l of r.install) out(`  ${l}`)
      return 0
    }
    default:
      out('用法：office-hub setup｜serve｜migrate｜bootstrap｜setup-link｜import-read｜import（說明在 packages/hub/cli.ts 檔頭）')
      return cmd ? 1 : 0
  }
}

const isMain = process.argv[1] && /packages[\\/]hub[\\/]cli\.ts$/.test(process.argv[1])
if (isMain) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`錯誤：${(e as Error).message}\n`); process.exit(1) })
