#!/usr/bin/env node
// 把專案登記到 office-hub（大樓多一層樓）。init 開完專案呼叫；hub 沒開就記待辦，下次再登記。
//
//   node bin/hub-register.mjs <代號> <名稱> [--deciders a,b] [--endpoint https://…] [--secret-file <專案金鑰檔>]
//   node bin/hub-register.mjs --flush        把待辦一個一個再登記一次
//
// hub 在哪、服務金鑰：環境變數 HUB_URL／HUB_SERVICE_KEY，沒有就讀 ${KIT_STATE_DIR:-~/.ai-team-kit}/hub.env。
// 待辦：${KIT_STATE_DIR:-~/.ai-team-kit}/hub-pending/<代號>.json（不含任何金鑰）。
// 登記成功時 hub 回那個專案的樓層金鑰（只回一次），寫進 --secret-file 的 HUB_FLOOR_SECRET=（檔案權限 600）。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const STATE = process.env.KIT_STATE_DIR || join(homedir(), '.ai-team-kit')
const PENDING = join(STATE, 'hub-pending')

function readEnvFile(p) {
  const o = {}
  if (!existsSync(p)) return o
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return o
}
function conf() {
  const f = readEnvFile(join(STATE, 'hub.env'))
  return { url: process.env.HUB_URL || f.HUB_URL || '', key: process.env.HUB_SERVICE_KEY || f.HUB_SERVICE_KEY || '' }
}
function savePending(job, why) {
  mkdirSync(PENDING, { recursive: true })
  writeFileSync(join(PENDING, `${job.key}.json`), `${JSON.stringify({ ...job, why, at: new Date().toISOString() }, null, 2)}\n`)
  console.log(`辦公室樓層：hub 還沒開（${why}），記成待辦 ${join(PENDING, job.key + '.json')}；之後跑 node bin/hub-register.mjs --flush`)
}
function writeSecret(envFile, secret) {
  if (!envFile || !secret) return
  const cur = existsSync(envFile) ? readFileSync(envFile, 'utf8') : ''
  const next = cur.split('\n').filter((l) => !l.startsWith('HUB_FLOOR_SECRET=')).join('\n').replace(/\n*$/, '\n')
  writeFileSync(envFile, `${next}HUB_FLOOR_SECRET=${secret}\n`)
  chmodSync(envFile, 0o600)
}
async function register(job) {
  const { url, key } = conf()
  if (!url || !key) { savePending(job, '沒設 HUB_URL／HUB_SERVICE_KEY'); return false }
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/api/projects/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ key: job.key, name: job.name, deciders: job.deciders, endpoint: job.endpoint || undefined }),
      signal: AbortSignal.timeout(8000),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) { if (res.status >= 500) { savePending(job, `hub 回 ${res.status}`); return false } console.error(`辦公室樓層登記失敗：${j.error || res.status}`); return false }
    writeSecret(job.envFile, j.floor_secret)
    console.log(`辦公室樓層：${j.created ? '登記好了' : '已經登記過'}，${j.floor.floor_no}F ${j.floor.name}${j.deciders?.unknown?.length ? `（hub 還沒有這些帳號、沒設成決定人：${j.deciders.unknown.join('、')}）` : ''}`)
    rmSync(join(PENDING, `${job.key}.json`), { force: true })
    return true
  } catch (e) { savePending(job, `連不上 ${url}`); return false }
}

const args = process.argv.slice(2)
if (args[0] === '--flush') {
  const files = existsSync(PENDING) ? readdirSync(PENDING).filter((f) => f.endsWith('.json')) : []
  if (!files.length) { console.log('辦公室樓層：沒有待辦'); process.exit(0) }
  let ok = 0
  for (const f of files) { const job = JSON.parse(readFileSync(join(PENDING, f), 'utf8')); if (await register(job)) ok++ }
  console.log(`辦公室樓層：待辦 ${files.length} 個，登記好 ${ok} 個`)
  process.exit(0)
}
const pos = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }
const [key, name] = pos
if (!key || !name) { console.error('用法：node bin/hub-register.mjs <代號> <名稱> [--deciders a,b] [--endpoint …] [--secret-file …]'); process.exit(1) }
const job = { key, name, deciders: (opt('--deciders') || '').split(',').map((s) => s.trim()).filter(Boolean), endpoint: opt('--endpoint') || null, envFile: opt('--secret-file') || null }
await register(job)
process.exit(0) // 登記失敗不讓開專案失敗（記了待辦）
