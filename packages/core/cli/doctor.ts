/**
 * 健康檢查（npx ai-team-kit doctor）：一項一行、紅燈附修法。升級後與每天收件匣各跑一次，紅燈開任務給系統監測。
 *
 *   開關列都在（每位員工的總開關、已做告知、專案開關）｜migration 都登記、md5 對得上｜地端工人最近有心跳｜
 *   排程沒有停或一直失敗｜職責總表設定沒錯｜manifest 管的檔沒被專案改壞｜AI 金鑰（列出哪幾家有；只准訂閱的專案有就紅燈）｜決定紀錄格式都對
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentNotifyFlagKey } from '../flags'
import type { AgentRole } from '../agentCore/types'
import type { ResolvedProject } from '../project'
import type { Store } from '../store/types'
import { listMigrations } from '../store/migrate'
import { jobProblems, type DutyJob } from '../duty'
import { loadDecisions } from '../memory/decisions'

/** 看得出是哪一家的付費 API 金鑰（環境變數名 → 那一家） */
export const PAID_API_KEYS: Record<string, string> = {
  ANTHROPIC_API_KEY: 'Anthropic', OPENAI_API_KEY: 'OpenAI', GEMINI_API_KEY: 'Google', GOOGLE_API_KEY: 'Google', OPENROUTER_API_KEY: 'OpenRouter',
  DEEPSEEK_API_KEY: 'DeepSeek', GROQ_API_KEY: 'Groq', TOGETHER_API_KEY: 'Together', MISTRAL_API_KEY: 'Mistral', XAI_API_KEY: 'xAI',
}

export interface DoctorCheck { name: string; ok: boolean; detail: string; fix?: string }

export interface DoctorInput {
  store: Store
  project: ResolvedProject
  roles: AgentRole[]
  /** 已登記的 migration（檔名 → md5）；沒給就不檢查 */
  applied?: Record<string, string>
  env?: Record<string, string | undefined>
  /** 專案目錄（看 manifest、decisions） */
  projectDir?: string
  /** manifest 管的檔：路徑 → 模組版本的 md5（升級時寫進 .ai-team-kit/lock.json） */
  managed?: Record<string, string>
  duty?: DutyJob[]
  heartbeatMaxMinutes?: number
  now?: number
}

const md5 = (s: string) => createHash('md5').update(s).digest('hex')

export async function runDoctor(i: DoctorInput): Promise<{ ok: boolean; checks: DoctorCheck[] }> {
  const checks: DoctorCheck[] = []
  const now = i.now ?? Date.now()
  const add = (c: DoctorCheck) => checks.push(c)

  // 開關列
  const wantFlags = new Set<string>([...i.roles.map((r) => r.flagKey), ...i.roles.map((r) => agentNotifyFlagKey(r.id)), ...i.project.flags.map((f) => f.key), 'ai_local_dev'])
  const missing: string[] = []
  for (const k of wantFlags) if (!(await i.store.getFlag(k).catch(() => null))) missing.push(k)
  add({ name: '開關列都在', ok: !missing.length, detail: missing.length ? `缺 ${missing.length} 個：${missing.slice(0, 8).join('、')}` : `${wantFlags.size} 個都在`, fix: missing.length ? '跑一次 agents:sync（會補開關列）' : undefined })

  // migration
  if (i.applied) {
    const files = listMigrations()
    const notRun = files.filter((f) => !i.applied![f.file]).map((f) => f.file)
    const changed = files.filter((f) => i.applied![f.file] && i.applied![f.file] !== f.md5).map((f) => f.file)
    add({ name: 'migration 都登記', ok: !notRun.length && !changed.length, detail: notRun.length ? `還沒跑：${notRun.join('、')}` : changed.length ? `內容跟登記的不一樣：${changed.join('、')}` : `${files.length} 支都跑過`, fix: notRun.length ? 'npx ai-team-kit migrate' : changed.length ? 'migration 只加不改：改回原樣，要改請開新檔' : undefined })
  }

  // 地端心跳
  const hb = (await i.store.getSetting('system', 'local_heartbeat').catch(() => null))?.value as { at?: string } | undefined
  const age = hb?.at ? (now - Date.parse(hb.at)) / 60_000 : Infinity
  const maxMin = i.heartbeatMaxMinutes ?? 15
  add({ name: '地端工人有心跳', ok: age <= maxMin, detail: hb?.at ? `最後一次 ${Math.round(age)} 分鐘前` : '從來沒有回報過', fix: age <= maxMin ? undefined : '看工作主機上的背景排程有沒有在跑（macOS：launchctl list | grep 專案代號；Linux：systemctl --user list-timers 或 crontab -l；Windows：工作排程器）' })

  // 排程
  if (i.duty?.length) {
    const summary = await i.store.dutyRunSummary(new Date(now - 24 * 3600_000).toISOString())
    const probs = jobProblems(i.duty, summary, now)
    add({ name: '排程都在跑', ok: !probs.length, detail: probs.length ? probs.map((p) => `${p.label}：${p.detail}`).join('；').slice(0, 300) : `${i.duty.length} 支都正常`, fix: probs.length ? '照職責總表找負責人；收件匣會自動開單' : undefined })
  }

  // 付費金鑰：各家都能接（defineProject 的 aiPolicy.subscriptionOnly 打開的專案才不准有）
  const env = i.env ?? {}
  const keys = Object.entries(PAID_API_KEYS).filter(([k]) => !!env[k])
  const providers = [...new Set(keys.map(([, p]) => p))]
  if (i.project.aiPolicy?.subscriptionOnly) {
    add({ name: '環境沒有付費 API 金鑰', ok: !keys.length, detail: keys.length ? `有設：${keys.map(([k]) => k).join('、')}（這個專案只准訂閱）` : '只准訂閱，沒有付費金鑰', fix: keys.length ? '從工作主機的金鑰檔與 shell 設定拿掉（要退 API 得老闆點頭），或把 aiPolicy.subscriptionOnly 關掉' : undefined })
  } else {
    add({ name: 'AI 金鑰', ok: true, detail: keys.length ? `有金鑰的：${providers.join('、')}（${keys.map(([k]) => k).join('、')}）` : '沒有付費 API 金鑰（走訂閱或本機模型）' })
  }

  // manifest
  if (i.projectDir && i.managed) {
    const changed = Object.entries(i.managed).filter(([p, sum]) => { const f = join(i.projectDir!, p); return existsSync(f) && md5(readFileSync(f, 'utf8')) !== sum }).map(([p]) => p)
    add({ name: '模組管的檔沒被改', ok: !changed.length, detail: changed.length ? `被改過：${changed.join('、')}` : `${Object.keys(i.managed).length} 支都是模組版本`, fix: changed.length ? '專案的改動移到專案自己的檔；要改模組就照教訓流程搬進模組' : undefined })
  }

  // 決定紀錄
  if (i.projectDir) {
    const d = loadDecisions(join(i.projectDir, 'decisions'))
    add({ name: '決定紀錄格式都對', ok: !d.errors.length, detail: d.errors.length ? d.errors.join('；').slice(0, 300) : `${d.decisions.length} 則有效、${d.superseded.length} 則被取代`, fix: d.errors.length ? '照 decisions/README.md 的格式補齊' : undefined })
  }

  return { ok: checks.every((c) => c.ok), checks }
}

export function doctorText(r: { ok: boolean; checks: DoctorCheck[] }): string {
  return [...r.checks.map((c) => `${c.ok ? '綠' : '紅'}  ${c.name}：${c.detail}${!c.ok && c.fix ? `\n    修法：${c.fix}` : ''}`), r.ok ? '全綠' : '有紅燈'].join('\n')
}
