/**
 * Job descriptions → database (agents:sync). Run once per environment:
 *   AITEAM_DATABASE_URL="<that environment's connection string>" npx tsx scripts/agents-sync.ts
 * Keep the connection string in the project's own secrets file, never in the repo.
 */
import { agentsSync, PgStore } from '@baconaiplayer/ai-team-kit'
import project from '../aiteam.config'

const url = process.env.AITEAM_DATABASE_URL
if (!url) throw new Error('Set AITEAM_DATABASE_URL')
const store = new PgStore({ connectionString: url, schema: project.schema })
try {
  const rep = await agentsSync({ store, project, dir: new URL('../agents', import.meta.url).pathname })
  console.log(`Synced ${rep.roles} agents; flags added: ${rep.flagsInserted.join(', ') || '(none)'}`)
} finally {
  await store.close()
}
