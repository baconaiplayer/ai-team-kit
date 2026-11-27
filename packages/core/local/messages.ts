/** local（本機工人 API）回的錯誤字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

export const M = defineMessages({
  needAction: { 'zh-TW': 'action 必填', en: 'action is required' },
  needJob: { 'zh-TW': 'job 必填', en: 'job is required' },
  noReason: { 'zh-TW': '（沒寫原因）', en: '(no reason given)' },
  badStatus: { 'zh-TW': 'status 不對', en: 'invalid status' },
  unknownAction: { 'zh-TW': (v: { a: string }) => `不認得的 action：${v.a}`, en: (v: { a: string }) => `unknown action: ${v.a}` },
})
