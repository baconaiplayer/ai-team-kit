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
import { tr, type Locale } from '../i18n'
import { DOCTOR, SEMI, SEP } from './messages'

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
  const loc = i.project.locale ?? 'zh-TW'
  const t = tr(DOCTOR, loc)
  const sep = SEP[loc], semi = SEMI[loc]

  // 開關列
  const wantFlags = new Set<string>([...i.roles.map((r) => r.flagKey), ...i.roles.map((r) => agentNotifyFlagKey(r.id)), ...i.project.flags.map((f) => f.key), 'ai_local_dev'])
  const missing: string[] = []
  for (const k of wantFlags) if (!(await i.store.getFlag(k).catch(() => null))) missing.push(k)
  add({ name: t('flagsName'), ok: !missing.length, detail: missing.length ? t('flagsMissing', { n: missing.length, list: missing.slice(0, 8).join(sep) }) : t('flagsOk', { n: wantFlags.size }), fix: missing.length ? t('flagsFix') : undefined })

  // migration
  if (i.applied) {
    const files = listMigrations()
    const notRun = files.filter((f) => !i.applied![f.file]).map((f) => f.file)
    const changed = files.filter((f) => i.applied![f.file] && i.applied![f.file] !== f.md5).map((f) => f.file)
    add({ name: t('migName'), ok: !notRun.length && !changed.length, detail: notRun.length ? t('migNotRun', { list: notRun.join(sep) }) : changed.length ? t('migChanged', { list: changed.join(sep) }) : t('migOk', { n: files.length }), fix: notRun.length ? 'npx ai-team-kit migrate' : changed.length ? t('migChangedFix') : undefined })
  }

  // 地端心跳
  const hb = (await i.store.getSetting('system', 'local_heartbeat').catch(() => null))?.value as { at?: string } | undefined
  const age = hb?.at ? (now - Date.parse(hb.at)) / 60_000 : Infinity
  const maxMin = i.heartbeatMaxMinutes ?? 15
  add({ name: t('hbName'), ok: age <= maxMin, detail: hb?.at ? t('hbLast', { n: Math.round(age) }) : t('hbNever'), fix: age <= maxMin ? undefined : t('hbFix') })

  // 排程
  if (i.duty?.length) {
    const summary = await i.store.dutyRunSummary(new Date(now - 24 * 3600_000).toISOString())
    const probs = jobProblems(i.duty, summary, now)
    add({ name: t('dutyName'), ok: !probs.length, detail: probs.length ? probs.map((p) => `${p.label}${loc === 'en' ? ': ' : '：'}${p.detail}`).join(semi).slice(0, 300) : t('dutyOk', { n: i.duty.length }), fix: probs.length ? t('dutyFix') : undefined })
  }

  // 付費金鑰：各家都能接（defineProject 的 aiPolicy.subscriptionOnly 打開的專案才不准有）
  const env = i.env ?? {}
  const keys = Object.entries(PAID_API_KEYS).filter(([k]) => !!env[k])
  const providers = [...new Set(keys.map(([, p]) => p))]
  if (i.project.aiPolicy?.subscriptionOnly) {
    add({ name: t('keysName'), ok: !keys.length, detail: keys.length ? t('keysSet', { list: keys.map(([k]) => k).join(sep) }) : t('keysNone'), fix: keys.length ? t('keysFix') : undefined })
  } else {
    add({ name: t('aiName'), ok: true, detail: keys.length ? t('aiHave', { providers: providers.join(sep), keys: keys.map(([k]) => k).join(sep) }) : t('aiNone') })
  }

  // manifest
  if (i.projectDir && i.managed) {
    const changed = Object.entries(i.managed).filter(([p, sum]) => { const f = join(i.projectDir!, p); return existsSync(f) && md5(readFileSync(f, 'utf8')) !== sum }).map(([p]) => p)
    add({ name: t('manName'), ok: !changed.length, detail: changed.length ? t('manChanged', { list: changed.join(sep) }) : t('manOk', { n: Object.keys(i.managed).length }), fix: changed.length ? t('manFix') : undefined })
  }

  // 決定紀錄
  if (i.projectDir) {
    const d = loadDecisions(join(i.projectDir, 'decisions'))
    add({ name: t('decName'), ok: !d.errors.length, detail: d.errors.length ? d.errors.join(semi).slice(0, 300) : t('decOk', { n: d.decisions.length, m: d.superseded.length }), fix: d.errors.length ? t('decFix') : undefined })
  }

  return { ok: checks.every((c) => c.ok), checks }
}

export function doctorText(r: { ok: boolean; checks: DoctorCheck[] }, locale: Locale = 'zh-TW'): string {
  const t = tr(DOCTOR, locale)
  const colon = locale === 'en' ? ': ' : '：'
  return [...r.checks.map((c) => `${c.ok ? t('green') : t('red')}  ${c.name}${colon}${c.detail}${!c.ok && c.fix ? `\n    ${t('fix')}${c.fix}` : ''}`), r.ok ? t('allGreen') : t('someRed')].join('\n')
}
