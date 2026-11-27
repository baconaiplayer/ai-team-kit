import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

describe('scripts/scan-forbidden.sh', () => {
  it('自我測試：假金鑰與專屬字一定紅燈、乾淨的綠燈', () => {
    const out = execFileSync('bash', ['scripts/scan-forbidden.sh', '--self-test'], { encoding: 'utf8' })
    expect(out).not.toContain('自我測試失敗')
    expect(out.match(/✓/g)?.length).toBe(7)
  })
})
