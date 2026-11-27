/**
 * `ai detect`／init 印的「這台電腦有什麼 AI」：zh-TW 直接用 detectAi 的 summary；en 照同樣的資料用英文重排。
 */
import type { DetectResult } from '../models/detect'
import type { Locale } from '../i18n'

const CLI_LABELS_EN: Record<string, string> = {
  'claude-cli': 'Claude (subscription, claude -p)',
  'codex-cli': 'Codex (subscription, codex exec)',
  'gemini-cli': 'Gemini (gemini -p)',
}

/** 來源名稱（英文）：CLI 換英文，本機伺服器「本機模型伺服器（…）」→「Local model server (…)」，其他是品牌名照用 */
export function sourceLabelEn(s: { id: string; label: string }): string {
  if (CLI_LABELS_EN[s.id]) return CLI_LABELS_EN[s.id]
  const m = s.label.match(/^本機模型伺服器（(.+)）$/)
  return m ? `Local model server (${m[1]})` : s.label
}

const noteEn = (note: string | undefined, kind: string) => (!note ? '' : kind === 'local' ? 'local, free, data stays on this computer' : note)

export function aiDetectText(r: Pick<DetectResult, 'sources' | 'models' | 'codingAgent' | 'summary'>, locale: Locale = 'zh-TW'): string {
  if (locale !== 'en') return r.summary
  if (!r.sources.length) {
    return 'No AI found on this computer: no logged-in CLI, no local model server and no API key. Rule-based work still runs; to let the AI staff think, install one (e.g. Ollama, free and local, or log in to claude / codex), or put an API key for any provider in the settings file.'
  }
  const order = { cli: 0, local: 1, api: 2 } as const
  const ranked = [...r.sources].sort((a, b) => order[a.kind] - order[b.kind])
  const line = (d: 'light' | 'standard' | 'heavy') => r.models[d].map((x) => `${x.provider}/${x.model || 'default'}`).join(', ') || '(none)'
  const ca = r.codingAgent
  return [
    `Found ${r.sources.length} AI source${r.sources.length === 1 ? '' : 's'}:`,
    ...ranked.map((s) => {
      const n = noteEn(s.note, s.kind)
      return `  - ${sourceLabelEn(s)}${s.models.length ? ` (${s.models.length} model${s.models.length === 1 ? '' : 's'})` : ''}${n ? `: ${n}` : ''}`
    }),
    `Light → ${line('light')}`,
    `Standard → ${line('standard')}`,
    `Heavy → ${line('heavy')}`,
    ca ? `Coding: ${ca.id}${ca.sandbox === 'verified' ? ' (sandbox verified)' : ' (experimental)'}` : 'Coding: no AI coding tool found (the local dev worker stays idle; everything else runs as usual)',
  ].join('\n')
}
