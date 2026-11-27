/**
 * 改動風險分級（跟 scripts/change-risk.sh 同一套規則，Node 版給各平台的推版工人用，不靠 bash）。
 *   ① 核心高風險（資料庫、部署設定、護欄本身、權限登入、金流、訂單、會員資料）→ high，專案規則改不掉
 *   ② 專案規則（change-risk.rules：一行「level<TAB>glob<TAB>理由」，第一條對到的算數）
 *   ③ 核心低風險（文件、測試、畫面）→ low；都沒對到 → high（判不出來一律當高風險）
 * 規則檔一律由呼叫端從可信的 commit 取（正式站那個），不讀工作目錄。
 */

type Rule = { level: 'high' | 'low' | 'unknown'; why: string; pats: string[] }

const CORE: Rule[] = [
  { level: 'high', why: '資料庫', pats: ['*/migrations/*', 'migrations/*', '*.sql', 'supabase/*', '*/supabase/*'] },
  { level: 'high', why: '部署設定／護欄', pats: ['*vercel.json', '*next.config.*', '.env*', '*/.env*', '*package.json', '*package-lock.json', '*pnpm-lock.yaml', '*yarn.lock', '*/middleware.ts', 'middleware.ts', '.github/*', 'worker/*', '*/worker/*', 'scripts/should-build.sh', 'scripts/change-risk.sh', 'change-risk.rules', '*dockerfile*', '*.plist', 'ai/*', 'aiteam.config.ts'] },
  { level: 'high', why: '權限／登入／會員資料', pats: ['*permission*', '*/auth/*', '*auth.ts', '*login*', '*oauth*', '*session*', '*rbac*', '*/admin/*', '*apikey*', '*/api/user*', '*account*', '*member*', '*phone*', '*crypto*', '*secret*', '*token*'] },
  { level: 'high', why: '金流', pats: ['*payment*', '*billing*', '*invoice*', '*refund*', '*checkout*', '*settlement*', '*payout*', '*withdraw*', '*wallet*', '*coupon*', '*price*', '*pricing*', '*subscription*', '*ledger*'] },
  { level: 'high', why: '訂單／配送', pats: ['*order*', '*delivery*', '*logistics*', '*shipping*', '*inventory*', '*stock*', '*return*'] },
  { level: 'low', why: '文件', pats: ['*.md', 'docs/*', '*/docs/*'] },
  { level: 'low', why: '測試', pats: ['*/tests/*', 'tests/*', '*.test.*', '*.spec.*', '*tsconfig.tsbuildinfo', '*__snapshots__*'] },
  { level: 'unknown', why: 'API（不在低風險清單）', pats: ['*/api/*'] },
  { level: 'low', why: '畫面', pats: ['*/components/*', 'components/*', '*/public/*', 'public/*', '*.css', '*.scss', '*.png', '*.jpg', '*.jpeg', '*.webp', '*.svg', '*.gif', '*.ico', '*.mp3', '*.mp4', '*.woff2', '*/page.tsx', '*/layout.tsx', '*/loading.tsx', '*/not-found.tsx', '*/error.tsx'] },
]

/** bash 的 [[ x == pat ]]：* 什麼都對（含 /）、? 一個字、[...] 字元組 */
export function globMatch(text: string, pat: string): boolean {
  let re = '^'
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i]
    if (c === '*') re += '.*'
    else if (c === '?') re += '.'
    else if (c === '[') {
      const j = pat.indexOf(']', i + 1)
      if (j < 0) re += '\\['
      else { re += `[${pat.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`; i = j }
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  return new RegExp(`${re}$`, 's').test(text)
}

function core(lc: string): { level: Rule['level']; why: string } {
  for (const r of CORE) if (r.pats.some((p) => globMatch(lc, p))) return { level: r.level, why: r.why }
  return { level: 'unknown', why: '判不出來' }
}

export function parseRiskRules(text: string): { level: string; pat: string; why: string }[] {
  return text.split(/\r?\n/).map((l) => l.split('\t')).filter((p) => p[0] && !p[0].startsWith('#') && p[1]).map((p) => ({ level: p[0].trim(), pat: p[1].trim(), why: (p[2] ?? '').trim() || '專案規則' }))
}

export function classifyPath(path: string, rules: { level: string; pat: string; why: string }[] = []): { level: 'high' | 'low'; why: string } {
  const lc = path.toLowerCase()
  const c = core(lc)
  if (c.level === 'high') return { level: 'high', why: c.why }
  for (const r of rules) if (globMatch(lc, r.pat)) return { level: r.level === 'low' ? 'low' : 'high', why: r.why }
  return c.level === 'low' ? { level: 'low', why: c.why } : { level: 'high', why: `${c.why}（判不出來一律當高風險）` }
}

/** 一組檔案的風險：有一支 high 就是 high；沒有檔案＝low */
export function changeRisk(files: string[], rulesText = ''): { risk: 'high' | 'low'; reasons: string[]; files: { path: string; level: 'high' | 'low'; why: string }[] } {
  const rules = parseRiskRules(rulesText)
  const out = files.filter(Boolean).map((p) => ({ path: p, ...classifyPath(p, rules) }))
  const high = out.filter((f) => f.level === 'high')
  return { risk: high.length ? 'high' : 'low', reasons: [...new Set((high.length ? high : out).map((f) => f.why.replace(/（判不出來一律當高風險）$/, '')))], files: out }
}
