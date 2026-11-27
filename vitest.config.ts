import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@baconaiplayer/ai-team-kit': fileURLToPath(new URL('./packages/core/index.ts', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts'],
    // 沒有專案的地方語言跟系統走（getLocale）；測試固定繁中，英文的測試自己指定，結果才不會因為電腦語言不同而不同
    env: { AITEAM_LANG: 'zh-TW' },
    // Postgres 版（KIT_TEST_PG_URL）走遠端資料庫，一個測試幾十次往返；記憶體版不受影響
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
