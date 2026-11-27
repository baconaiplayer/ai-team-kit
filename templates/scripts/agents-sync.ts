/**
 * 職位說明書 → 資料庫（agents:sync）。每個環境各跑一次：
 *   AITEAM_DATABASE_URL="<那個環境的連線字串>" npx tsx scripts/agents-sync.ts
 * 連線字串放專案自己的密鑰檔，不進 repo。
 */
import { agentsSync, PgStore } from '@baconaiplayer/ai-team-kit'
import project from '../aiteam.config'

const url = process.env.AITEAM_DATABASE_URL
if (!url) throw new Error('要設 AITEAM_DATABASE_URL')
const store = new PgStore({ connectionString: url, schema: project.schema })
try {
  const rep = await agentsSync({ store, project, dir: new URL('../agents', import.meta.url).pathname })
  console.log(`同步 ${rep.roles} 位員工；補了開關：${rep.flagsInserted.join('、') || '（沒有）'}`)
} finally {
  await store.close()
}
