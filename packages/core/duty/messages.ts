/** duty（職責、排程健康）給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type J = { label: string }

export const M = defineMessages({
  never: { 'zh-TW': '從來沒有跑過的紀錄', en: 'No record of it ever running' },
  lastFailed: { 'zh-TW': (v: { err: string }) => `最後一次失敗：${v.err}`, en: (v: { err: string }) => `Last run failed: ${v.err}` },
  stale: { 'zh-TW': (v: { h: number; max: number }) => `已經 ${v.h} 小時沒跑（應該 ${v.max} 小時內）`, en: (v: { h: number; max: number }) => `Has not run for ${v.h} hours (should run within ${v.max} hours)` },
  errors: { 'zh-TW': (v: { n: number }) => `近 24 小時有 ${v.n} 次沒做成`, en: (v: { n: number }) => `Failed ${v.n} time${v.n === 1 ? '' : 's'} in the last 24 hours` },
  noOwner: { 'zh-TW': (v: { name: string; id: string }) => `「${v.name}」的負責人 ${v.id} 不存在`, en: (v: { name: string; id: string }) => `Owner ${v.id} of "${v.name}" does not exist` },
  noHelper: { 'zh-TW': (v: { name: string; id: string }) => `「${v.name}」的協作者 ${v.id} 不存在`, en: (v: { name: string; id: string }) => `Helper ${v.id} of "${v.name}" does not exist` },
  jobNoOwner: { 'zh-TW': (v: { name: string; id: string }) => `排程「${v.name}」的負責人 ${v.id} 不存在`, en: (v: { name: string; id: string }) => `Owner ${v.id} of scheduled job "${v.name}" does not exist` },
  jobNoTool: {
    'zh-TW': (v: { name: string; id: string; action: string }) => `排程「${v.name}」記在 ${v.id} 的 ${v.action}，但職位說明書沒列`,
    en: (v: { name: string; id: string; action: string }) => `Scheduled job "${v.name}" logs to ${v.id}'s ${v.action}, but the job description does not list it`,
  },
  jobNoArea: { 'zh-TW': (v: { name: string; area: string }) => `排程「${v.name}」對不到職責總表的「${v.area}」`, en: (v: { name: string; area: string }) => `Scheduled job "${v.name}" does not match "${v.area}" in the duty table` },
  failedN: { 'zh-TW': (v: J & { n: number; msg: string }) => `${v.label}沒做成 ${v.n} 次：${v.msg}`, en: (v: J & { n: number; msg: string }) => `${v.label} failed ${v.n} times: ${v.msg}` },
  failed1: { 'zh-TW': (v: J & { msg: string }) => `${v.label}沒做成：${v.msg}`, en: (v: J & { msg: string }) => `${v.label} failed: ${v.msg}` },
  ran: { 'zh-TW': (v: J) => `${v.label}跑完了`, en: (v: J) => `${v.label} finished` },
  notDone: { 'zh-TW': '沒做成', en: 'failed' },
  alertTitle: { 'zh-TW': (v: J & { detail: string }) => `排程要看一下：${v.label}（${v.detail}）`, en: (v: J & { detail: string }) => `Scheduled job needs a look: ${v.label} (${v.detail})` },
  recovered: { 'zh-TW': '排程恢復正常', en: 'Scheduled job is back to normal' },
  fixTitle: { 'zh-TW': (v: J) => `修排程：${v.label}（兩天沒恢復）`, en: (v: J) => `Fix scheduled job: ${v.label} (not recovered for two days)` },
})
