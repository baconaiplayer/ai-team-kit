import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = 'migrations/aiteam'
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()

describe('migrations/aiteam', () => {
  it('檔名四位數編號、不撞號', () => {
    const nums = files.map((f) => f.slice(0, 4))
    for (const f of files) expect(f).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/)
    expect(new Set(nums).size).toBe(nums.length)
  })

  for (const f of files) {
    const sql = readFileSync(join(dir, f), 'utf8')
    it(`${f}：建的每張表都在權限清單裡（service_role 有、anon／authenticated 沒有）`, () => {
      const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS aiteam\.([a-z_]+)/g)].map((m) => m[1])
      const grantBlock = sql.match(/FOREACH t IN ARRAY ARRAY\[([\s\S]*?)\] LOOP/)?.[1] ?? ''
      const granted = [...grantBlock.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
      for (const t of tables) expect(granted, `${t} 沒有 GRANT`).toContain(t)
      expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE aiteam\.%I TO service_role/)
      expect(sql).not.toMatch(/GRANT[^;]*TO\s+(anon|authenticated)\b/i)
    })
    it(`${f}：只動 aiteam schema、不用 serial`, () => {
      expect(sql).not.toMatch(/\bpublic\.[a-z_]+/i)
      expect(sql).not.toMatch(/\b(big)?serial\b/i)
    })
  }
})
