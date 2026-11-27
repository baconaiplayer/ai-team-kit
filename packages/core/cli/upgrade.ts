/**
 * 升級時不碰團隊狀態（照 ai-team-kit.manifest.json）：
 *   kit_managed：模組管的檔，直接換成新版——**但專案改過（跟上次升級留下的 .ai-team-kit/lock.json 的 md5 不一樣）就停下**，開任務給技術長，不硬蓋。
 *   "<glob>#kit-block"：只換檔案裡 <!-- ai-team-kit:begin --> 到 <!-- ai-team-kit:end --> 那一段，其他是專案自己的。
 *   project_state：永遠不動（角色設定、記憶、決定紀錄、PRD、教訓、專案的 CLAUDE.md 與業務程式）。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tr, type Locale } from '../i18n'
import { UPGRADE } from './messages'

export interface Manifest { kit_managed: string[]; project_state: string[] }
export interface UpgradePlan { write: { path: string; content: string }[]; blocked: { path: string; why: string }[]; untouched: string[] }

const md5 = (s: string) => createHash('md5').update(s).digest('hex')
const BEGIN = '<!-- ai-team-kit:begin -->'
const END = '<!-- ai-team-kit:end -->'

export function globToRe(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i++; if (glob[i + 1] === '/') i++ }
    else if (c === '*') re += '[^/]*'
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

const matches = (globs: string[], path: string) => globs.some((g) => globToRe(g.split('#')[0]).test(path))
const blockGlob = (m: Manifest, path: string) => m.kit_managed.some((g) => g.endsWith('#kit-block') && globToRe(g.split('#')[0]).test(path))

export function kitBlock(s: string): string | null {
  const a = s.indexOf(BEGIN), b = s.indexOf(END)
  return a >= 0 && b > a ? s.slice(a, b + END.length) : null
}
export function replaceKitBlock(old: string, next: string): string | null {
  const ob = kitBlock(old), nb = kitBlock(next)
  if (!ob || !nb) return null
  return old.replace(ob, nb)
}

/** 算升級計畫：files＝新版的檔（專案內的相對路徑 → 內容）；lock＝上次升級寫下的 md5（模組管的那一份／那一段） */
export function upgradePlan(o: { projectDir: string; manifest: Manifest; files: Record<string, string>; lock: Record<string, string>; locale?: Locale }): UpgradePlan {
  const t = tr(UPGRADE, o.locale ?? 'zh-TW')
  const plan: UpgradePlan = { write: [], blocked: [], untouched: [] }
  for (const [path, content] of Object.entries(o.files)) {
    if (matches(o.manifest.project_state, path) && !matches(o.manifest.kit_managed, path)) { plan.untouched.push(path); continue }
    if (!matches(o.manifest.kit_managed, path)) { plan.untouched.push(path); continue }
    const full = join(o.projectDir, path)
    const cur = existsSync(full) ? readFileSync(full, 'utf8') : null
    if (blockGlob(o.manifest, path)) {
      if (cur == null) { plan.write.push({ path, content }); continue }
      const cb = kitBlock(cur)
      if (!cb) { plan.blocked.push({ path, why: t('noMarkers') }); continue }
      if (o.lock[path] && o.lock[path] !== md5(cb)) { plan.blocked.push({ path, why: t('blockChanged') }); continue }
      const next = replaceKitBlock(cur, content)
      if (next == null) { plan.blocked.push({ path, why: t('noBlock') }); continue }
      if (next !== cur) plan.write.push({ path, content: next })
      continue
    }
    if (cur != null && o.lock[path] && o.lock[path] !== md5(cur)) { plan.blocked.push({ path, why: t('fileChanged') }); continue }
    if (cur !== content) plan.write.push({ path, content })
  }
  return plan
}

/** 照計畫寫檔、更新 lock（只在沒有被擋的時候整批寫；有被擋的就一個都不寫，交給技術長） */
export function applyUpgrade(o: { projectDir: string; manifest: Manifest; plan: UpgradePlan; lock: Record<string, string> }): { written: string[]; lock: Record<string, string> } | { blocked: UpgradePlan['blocked'] } {
  if (o.plan.blocked.length) return { blocked: o.plan.blocked }
  const lock = { ...o.lock }
  for (const w of o.plan.write) {
    const full = join(o.projectDir, w.path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, w.content)
    lock[w.path] = md5(blockGlob(o.manifest, w.path) ? kitBlock(w.content) ?? w.content : w.content)
  }
  mkdirSync(join(o.projectDir, '.ai-team-kit'), { recursive: true })
  writeFileSync(join(o.projectDir, '.ai-team-kit', 'lock.json'), JSON.stringify({ managed: lock }, null, 2))
  return { written: o.plan.write.map((w) => w.path), lock }
}
