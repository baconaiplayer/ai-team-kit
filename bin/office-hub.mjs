#!/usr/bin/env node
// office-hub 指令列：用 tsx 跑 packages/hub/cli.ts（說明在那支檔頭）。
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const tsx = require.resolve('tsx')
const r = spawnSync(process.execPath, ['--import', tsx, join(here, '..', 'packages', 'hub', 'cli.ts'), ...process.argv.slice(2)], { stdio: 'inherit' })
process.exit(r.status ?? 1)
