/** alerts（老闆通報）給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type RB = { name: string; why: string; nth: number; paused: boolean }

export const M = defineMessages({
  stillDown: { 'zh-TW': (v: { title: string }) => `仍未恢復：${v.title}`, en: (v: { title: string }) => `Still not fixed: ${v.title}` },
  recovered: { 'zh-TW': (v: { title: string }) => `已恢復：${v.title}`, en: (v: { title: string }) => `Recovered: ${v.title}` },
  tagRecovered: { 'zh-TW': '已恢復', en: 'Recovered' },
  tagDigest: { 'zh-TW': '摘要', en: 'Digest' },
  tagAlert: { 'zh-TW': '通報', en: 'Alert' },
  tagged: { 'zh-TW': (v: { tag: string; title: string }) => `【${v.tag}】${v.title}`, en: (v: { tag: string; title: string }) => `[${v.tag}] ${v.title}` },
  sourceError: { 'zh-TW': (v: { name: string; msg: string }) => `${v.name}：${v.msg}`, en: (v: { name: string; msg: string }) => `${v.name}: ${v.msg}` },
  onlyDeciders: { 'zh-TW': '只有決定人可以訂閱老闆通報', en: 'Only deciders can subscribe to owner alerts' },
  // rollbackTitle
  rbWhy: { 'zh-TW': (v: { reason: string }) => `：${v.reason}`, en: (v: { reason: string }) => `: ${v.reason}` },
  rbFailed: { 'zh-TW': (v: RB) => `${v.name}該退版但退不回去${v.why}`, en: (v: RB) => `${v.name} needed a rollback but could not roll back${v.why}` },
  rbNth: {
    'zh-TW': (v: RB) => `${v.name} 24 小時內第 ${v.nth} 次退版${v.paused ? '，自動推版已暫停、改排下一期' : ''}${v.why}`,
    en: (v: RB) => `${v.name}: rollback #${v.nth} within 24 hours${v.paused ? '; auto-release is paused and moved to the next period' : ''}${v.why}`,
  },
  rbSecond: { 'zh-TW': (v: RB) => `${v.name}同一處 24 小時內第 2 次退版${v.why}`, en: (v: RB) => `${v.name}: second rollback of the same change within 24 hours${v.why}` },
  rbFirst: { 'zh-TW': (v: RB) => `${v.name}自動退回上一版${v.why}`, en: (v: RB) => `${v.name} was rolled back to the previous version${v.why}` },
  // sources
  siteStatus: { 'zh-TW': (v: { status: number }) => `回 ${v.status}`, en: (v: { status: number }) => `returned ${v.status}` },
  siteDown: { 'zh-TW': (v: { title: string }) => `${v.title}打不開`, en: (v: { title: string }) => `${v.title} is down` },
  siteName: { 'zh-TW': '網站', en: 'The site' },
  rollbackBody: { 'zh-TW': (v: { version: string }) => `${v.version} 自動退回上一版，24～48 小時內修好補上線。`, en: (v: { version: string }) => `${v.version} was rolled back automatically; it will be fixed and re-released within 24-48 hours.` },
  makeup: { 'zh-TW': (v: { version: string }) => `已恢復：${v.version} 補上線了`, en: (v: { version: string }) => `Recovered: ${v.version} is live again` },
  workerDown: { 'zh-TW': (v: { min: number }) => `地端 ${v.min} 分鐘沒回報`, en: (v: { min: number }) => `Work machine silent for ${v.min} minutes` },
  workerDownBody: { 'zh-TW': '地端 PM、本機開發都停了，排程照舊會改走備援。', en: 'The work machine PM and local dev worker have both stopped; scheduled jobs will fall back to the backup path.' },
  aiCost: { 'zh-TW': (v: { usd: string }) => `今天 AI 費用 US$${v.usd}，比近 7 天平均高很多`, en: (v: { usd: string }) => `AI spend today is US$${v.usd}, far above the 7-day average` },
  aiCostBody: { 'zh-TW': '看一下是哪個員工或排程在大量呼叫 API。', en: 'Check which agent or scheduled job is calling the API so much.' },
  decisions: { 'zh-TW': (v: { n: number }) => `有 ${v.n} 件待確認要你決定`, en: (v: { n: number }) => `${v.n} approval${v.n === 1 ? '' : 's'} waiting for your decision` },
  dutyBroken: { 'zh-TW': (v: { title: string }) => `排程壞了兩天還沒修好：${v.title}`, en: (v: { title: string }) => `Scheduled job broken for two days, still not fixed: ${v.title}` },
  dutyBrokenBody: { 'zh-TW': '已經派技術長修。', en: 'The CTO has been assigned to fix it.' },
  lastWeekAi: { 'zh-TW': '上週 AI 用量', en: 'AI usage last week' },
  fixedYesterday: { 'zh-TW': (v: { n: number }) => `昨天自動修了 ${v.n} 件`, en: (v: { n: number }) => `Auto-fixed yesterday: ${v.n}` },
  released: { 'zh-TW': (v: { list: string[] }) => `上線了：${v.list.join('、')}`, en: (v: { list: string[] }) => `Released: ${v.list.join(', ')}` },
  noRelease: { 'zh-TW': '昨天沒有上線', en: 'Nothing released yesterday' },
  digest: { 'zh-TW': '每天摘要', en: 'Daily digest' },
})
