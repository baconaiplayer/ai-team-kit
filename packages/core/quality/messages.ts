/** quality（交叉審查與自動修正）給人看的字、給 AI 的指示（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type TK = { target: string; key: string }

export const M = defineMessages({
  retryNote: {
    'zh-TW': (v: { list: string }) => `退回：${v.list}。只改有問題的地方，其餘照舊。`,
    en: (v: { list: string }) => `Sent back: ${v.list}. Fix only the parts with problems; keep everything else as is.`,
  },
  sep: { 'zh-TW': '；', en: '; ' },
  blockLog: {
    'zh-TW': (v: { fixed: boolean; list: string }) => `品質檢查${v.fixed ? '退回重寫' : '擋下'}：${v.list}`,
    en: (v: { fixed: boolean; list: string }) => `Quality check ${v.fixed ? 'sent back for a rewrite' : 'blocked it'}: ${v.list}`,
  },
  blockAgg: {
    'zh-TW': (v: { fixed: number; blocked: number }) => `品質檢查：退回重寫 ${v.fixed} 次、擋下沒發 ${v.blocked} 次`,
    en: (v: { fixed: number; blocked: number }) => `Quality check: sent back for rewrite ${v.fixed} times, blocked (not sent) ${v.blocked} times`,
  },
  fixTitle: { 'zh-TW': (v: { label: string; n: number }) => `改：${v.label}（${v.n} 個問題）`, en: (v: { label: string; n: number }) => `Fix: ${v.label} (${v.n} problem${v.n === 1 ? '' : 's'})` },
  planLabel: { 'zh-TW': (v: { dev: boolean; period: string }) => `${v.dev ? '開發' : '營運'} ${v.period} 的規劃`, en: (v: { dev: boolean; period: string }) => `${v.dev ? 'Dev' : 'Ops'} plan for ${v.period}` },
  rewritePlan: { 'zh-TW': (v: { key: string }) => `照審查意見重寫 ${v.key}`, en: (v: { key: string }) => `Rewrite ${v.key} per the review` },
  noContent: { 'zh-TW': '修正單沒有內容', en: 'The fix ticket is empty' },
  escTitle: { 'zh-TW': (v: { n: number; title: string }) => `自動修了 ${v.n} 次還沒過：${v.title}`, en: (v: { n: number; title: string }) => `Still failing after ${v.n} auto-fixes: ${v.title}` },
  escSummary: {
    'zh-TW': (v: { n: number; boss: string | null; note: string }) => `24 小時內自動修了 ${v.n} 次還沒過，交給上級${v.boss ? `（${v.boss}）` : ''}：${v.note}`,
    en: (v: { n: number; boss: string | null; note: string }) => `Auto-fixed ${v.n} times in 24 hours and still failing; handed to the manager${v.boss ? ` (${v.boss})` : ''}: ${v.note}`,
  },
  alreadyOk: { 'zh-TW': (v: TK) => `重新檢查已經沒問題，結案：${v.target} ${v.key}`, en: (v: TK) => `Re-checked and it is fine now; closed: ${v.target} ${v.key}` },
  needTool: {
    'zh-TW': (v: TK & { role: string; note: string }) => `${v.role}要改「${v.target} ${v.key}」的文字，把跟現況不符的地方改掉：${v.note}。需要一個能照 id 改那一則文字的工具（寫 action_logs），補好這張任務回來接著做。`,
    en: (v: TK & { role: string; note: string }) => `${v.role} needs to edit the text of "${v.target} ${v.key}" to fix what does not match reality: ${v.note}. Needs a tool that edits that text by id (writes action_logs); once it exists, this task resumes.`,
  },
  needToolSummary: { 'zh-TW': (v: { tool: string }) => `缺工具「${v.tool}」改公開文字，派技術長補`, en: (v: { tool: string }) => `Missing tool "${v.tool}" to edit public text; asked the CTO to build it` },
  planPrompt: {
    'zh-TW': (v: TK & { tool?: string; retry: string }) => `這張是品質檢查退回：${v.tool ? `用 ${v.tool} ` : ''}把「${v.target} ${v.key}」的問題改掉，只改有問題的字。\n${v.retry}${v.tool ? '' : '沒有能改字的工具就 gap 請技術長補。'}`,
    en: (v: TK & { tool?: string; retry: string }) => `This task was sent back by the quality check: ${v.tool ? `use ${v.tool} to ` : ''}fix the problems in "${v.target} ${v.key}", changing only the words that are wrong. Answer in English.\n${v.retry}${v.tool ? '' : ' If there is no tool that can edit the text, raise a gap so the CTO builds one.'}`,
  },
  fixedOk: { 'zh-TW': (v: TK) => `照審查意見改好、重查通過：${v.target} ${v.key}`, en: (v: TK) => `Fixed per the review and re-check passed: ${v.target} ${v.key}` },
  stillBad: { 'zh-TW': (v: { list: string }) => `改完重查還有問題：${v.list}`, en: (v: { list: string }) => `Still has problems after the fix: ${v.list}` },
})
