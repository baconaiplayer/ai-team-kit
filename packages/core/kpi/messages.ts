/** kpi（績效）給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type R = { a: number; b: number; target: number; next: number }

export const M = defineMessages({
  ratchet: { 'zh-TW': (v: R) => `連兩週達標（${v.a}、${v.b}），目標 ${v.target}→${v.next}`, en: (v: R) => `Met the target two weeks in a row (${v.a}, ${v.b}); target ${v.target}→${v.next}` },
  ratchetGrowth: { 'zh-TW': (v: R) => `連兩週成長達標，目標 ${v.target}%→${v.next}%`, en: (v: R) => `Growth target met two weeks in a row; target ${v.target}%→${v.next}%` },
  computeFailed: { 'zh-TW': (v: { msg: string }) => `算不出來：${v.msg}`, en: (v: { msg: string }) => `Could not compute: ${v.msg}` },
  keepTitle: { 'zh-TW': (v: { label: string; target: number }) => `${v.label}守住目標 ${v.target}`, en: (v: { label: string; target: number }) => `Keep ${v.label} at target ${v.target}` },
  dutyDone: { 'zh-TW': '這週有做這件事的紀錄', en: 'There is a record of doing this this week' },
  stretchTitle: { 'zh-TW': (v: { label: string; n: number }) => `${v.label}衝到 ${v.n}`, en: (v: { label: string; n: number }) => `Push ${v.label} to ${v.n}` },
  stretchDone: { 'zh-TW': (v: { label: string }) => `${v.label}達到衝刺目標`, en: (v: { label: string }) => `${v.label} reaches the stretch target` },
  ownWork: { 'zh-TW': '自己的工作', en: 'your own work' },
  improveTitle: { 'zh-TW': (v: { duty: string }) => `找一件「${v.duty}」可以做得更好的地方並試一次`, en: (v: { duty: string }) => `Find one thing in "${v.duty}" that could be done better and try it once` },
  improveDone: { 'zh-TW': '這週有一筆新做法的紀錄', en: 'There is a record of a new approach this week' },
  planTitle: { 'zh-TW': (v: { monday: string }) => `本週計劃（${v.monday}）`, en: (v: { monday: string }) => `This week's plan (${v.monday})` },
  rowNote: { 'zh-TW': (v: { status: string; actual: string }) => `${v.status}（${v.actual}）`, en: (v: { status: string; actual: string }) => `${v.status} (${v.actual})` },
  notYet: { 'zh-TW': '這週還沒算', en: 'Not computed yet this week' },
  didWork: { 'zh-TW': '這週有工作紀錄', en: 'Has work records this week' },
  noWork: { 'zh-TW': '這週沒有工作紀錄', en: 'No work records this week' },
})
