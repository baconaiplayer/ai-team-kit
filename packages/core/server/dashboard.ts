/**
 * 本機網頁儀表板（只聽 127.0.0.1）：待確認（同意／駁回）、團隊、最近做了什麼、AI 用量。
 * 同一個伺服器也接本機工人的 /api/cron/ai-local（帶 x-cron-secret）。
 *
 * 安全：只聽本機；第一次用啟動時印出來的網址（帶一次性 token）打開，換成 HttpOnly＋SameSite=Strict 的 cookie；
 * 寫入（同意／駁回）一定要 POST、要 cookie、Origin 要是自己 → 別的網頁騙不到。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AgentCore } from '../agentCore/core'
import { defineMessages, tr } from '../i18n'
import { handleAiLocal } from '../local/aiLocal'
import { usageReport } from '../models/usage'
import { decide, listPending } from '../owner'

const M = defineMessages({
  title: { 'zh-TW': 'AI 團隊', en: 'AI team' },
  pending: { 'zh-TW': '等你決定', en: 'Waiting for you' },
  none: { 'zh-TW': '沒有', en: 'Nothing' },
  approve: { 'zh-TW': '同意', en: 'Approve' },
  reject: { 'zh-TW': '駁回', en: 'Reject' },
  reason: { 'zh-TW': '原因（駁回時填）', en: 'Reason (for reject)' },
  why: { 'zh-TW': '為什麼', en: 'Why' },
  effect: { 'zh-TW': '同意後', en: 'If approved' },
  team: { 'zh-TW': '團隊', en: 'Team' },
  recent: { 'zh-TW': '最近做的事', en: 'Recent work' },
  usage: { 'zh-TW': '這週 AI 用量', en: 'AI usage this week' },
  calls: { 'zh-TW': (v: { n: number; ok: number }) => `${v.n} 次，成功 ${v.ok}%`, en: (v: { n: number; ok: number }) => `${v.n} calls, ${v.ok}% ok` },
  on: { 'zh-TW': '上班中', en: 'on' },
  off: { 'zh-TW': '休息', en: 'off' },
  denied: { 'zh-TW': '這個頁面要用帶通行碼的網址打開。請在專案資料夾執行：npx ai-team-kit dashboard（或在對話框跟 AI 說「打開儀表板」），它會幫你用瀏覽器打開。開過一次之後，這個瀏覽器 30 天內直接打這個網址就能進來。', en: 'This page needs the URL with its pass code. In the project folder run: npx ai-team-kit dashboard (or tell your AI "open the dashboard") and it opens the browser for you. After that, this browser can come straight here for 30 days.' },
  done: { 'zh-TW': '好了', en: 'Done' },
})

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const same = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

export interface DashboardOptions {
  core: AgentCore
  /** 用網頁按同意／駁回的人（決定人帳號） */
  owner: string
  /** 本機工人打 ai-local 的密碼 */
  cronSecret: string
  port?: number
  host?: string
  /** 本機 API 的金鑰（使用者的 AI 助理用 npx ai-team-kit status／approve／ask 打這裡）；沒給就不開 API */
  apiToken?: string
  secrets?: { token: string; session: string }
  /** 健康檢查（團隊上班時 doctor 走這裡，內建資料庫同時只能一個程式開） */
  doctor?: () => Promise<{ ok: boolean; text: string }>
  /** 交辦一件事給團隊（ask） */
  onAsk?: (text: string) => Promise<{ taskId: string; to: string }>
}

export async function startDashboard(o: DashboardOptions): Promise<{ server: Server; url: string; port: number }> {
  const t = tr(M, o.core.project.locale)
  // 通行碼與 cookie 可以由呼叫端固定（存在設定資料夾，重開團隊也沿用，瀏覽器 30 天內不用再帶通行碼）
  const token = o.secrets?.token ?? randomBytes(24).toString('base64url')
  const session = o.secrets?.session ?? randomBytes(24).toString('base64url')
  const host = o.host ?? '127.0.0.1'
  const cookieOk = (req: IncomingMessage) => (req.headers.cookie ?? '').split(/;\s*/).some((c) => c.startsWith('aiteam=') && same(c.slice(7), session))

  async function page(): Promise<string> {
    const core = o.core
    const pend = await listPending(core)
    const roles = core.allRoles()
    const flags = await Promise.all(roles.map((r) => core.isAgentEnabled(r)))
    const since = new Date(core.now().getTime() - 7 * 86_400_000).toISOString()
    const acts = (await core.store.listActions({ since })).slice(-25).reverse()
    let usage = ''
    try {
      const u = await usageReport(core.store, { since })
      usage = (u.byDifficulty ?? []).map((d: { difficulty?: string | null; calls: number; okRate?: number | null }) => `<li>${esc(d.difficulty ?? '-')}：${t('calls', { n: d.calls, ok: Math.round((d.okRate ?? 0) * 100) })}</li>`).join('')
    } catch { usage = '' }
    return `<!doctype html><html lang="${core.project.locale}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(core.project.name)} · ${t('title')}</title>
<style>body{font-family:system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1d1d1f;background:#fafafa}
h1{font-size:1.4rem}h2{font-size:1.05rem;margin-top:2rem;border-bottom:1px solid #ddd;padding-bottom:.3rem}
.card{background:#fff;border:1px solid #e5e5e5;border-radius:10px;padding:.8rem 1rem;margin:.6rem 0}.muted{color:#777;font-size:.9rem}
button{border:0;border-radius:6px;padding:.4rem .9rem;cursor:pointer;margin-right:.4rem}.ok{background:#1a7f37;color:#fff}.no{background:#d1242f;color:#fff}
input{padding:.35rem;border:1px solid #ccc;border-radius:6px;width:16rem}ul{padding-left:1.2rem}li{margin:.2rem 0}.tag{font-size:.8rem;padding:.05rem .4rem;border-radius:4px;background:#eee}</style>
<h1>${esc(core.project.name)} · ${t('title')}</h1>
<h2>${t('pending')}（${pend.length}）</h2>
${pend.length ? pend.map((d) => `<div class="card"><b>${esc(d.title)}</b> <span class="tag">${esc(d.type)}</span><div class="muted">${esc(d.agent.title)} · ${esc(d.expires_at ?? '')}</div>
<p>${t('why')}：${esc(d.why)}<br>${t('effect')}：${esc(d.effect)}</p>
<form method="post" action="/decide"><input type="hidden" name="id" value="${esc(d.id)}"><input name="note" placeholder="${t('reason')}">
<button class="ok" name="action" value="approve">${t('approve')}</button><button class="no" name="action" value="reject">${t('reject')}</button></form></div>`).join('') : `<p class="muted">${t('none')}</p>`}
<h2>${t('team')}（${roles.length}）</h2><ul>${roles.map((r, i) => `<li>${esc(r.title)} <span class="muted">${esc(r.department)}</span> <span class="tag">${flags[i] ? t('on') : t('off')}</span></li>`).join('')}</ul>
<h2>${t('recent')}</h2><ul>${acts.map((a) => `<li><span class="muted">${esc(a.created_at.slice(5, 16).replace('T', ' '))}</span> ${esc(core.getRole(a.agent_id)?.title ?? a.agent_id)}：${esc(a.summary ?? a.action)} <span class="tag">${esc(a.status)}</span></li>`).join('') || `<li class="muted">${t('none')}</li>`}</ul>
<h2>${t('usage')}</h2><ul>${usage || `<li class="muted">${t('none')}</li>`}</ul>
</html>`
  }

  async function body(req: IncomingMessage): Promise<string> {
    let raw = ''
    for await (const c of req) { raw += c; if (raw.length > 64_000) throw new Error('too large') }
    return raw
  }

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}`)
      // 本機工人
      if (url.pathname === '/api/cron/ai-local') {
        const raw = req.method === 'POST' ? await body(req) : ''
        const r = await handleAiLocal({ method: req.method ?? 'GET', headers: req.headers as Record<string, string>, body: raw ? JSON.parse(raw) : undefined }, { store: o.core.store, secret: o.cronSecret })
        res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify(r.body))
        return
      }
      // 本機 API（Authorization: Bearer <apiToken>）：給使用者的 AI 助理在對話框裡操作團隊
      if (url.pathname.startsWith('/api/') && o.apiToken) {
        const auth = String(req.headers.authorization ?? '')
        if (!auth.startsWith('Bearer ') || !same(auth.slice(7), o.apiToken)) { res.writeHead(401).end(); return }
        const json = (code: number, v: unknown) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(v))
        const core = o.core
        if (req.method === 'GET' && url.pathname === '/api/status') {
          const roles = core.allRoles()
          const flags = await Promise.all(roles.map((r) => core.isAgentEnabled(r)))
          const since = new Date(core.now().getTime() - 86_400_000).toISOString()
          const acts = await core.store.listActions({ since })
          const open = await core.store.listTasks({ status: ['todo', 'doing', 'awaiting_approval'], limit: 200 })
          return json(200, {
            project: { key: core.project.key, name: core.project.name, locale: core.project.locale },
            team: roles.map((r, i) => ({ id: r.id, title: r.title, on: flags[i] })),
            pending: (await listPending(core)).length,
            openTasks: open.map((x) => ({ id: x.id, assignee: x.assignee, title: x.title, status: x.status })).slice(0, 30),
            last24h: acts.slice(-30).reverse().map((a) => ({ at: a.created_at, agent: core.getRole(a.agent_id)?.title ?? a.agent_id, summary: a.summary ?? a.action, status: a.status })),
          })
        }
        if (req.method === 'GET' && url.pathname === '/api/approvals') {
          const rows = await listPending(core)
          const codes = await Promise.all(rows.map((d) => core.store.getApproval(d.id)))
          return json(200, rows.map((d, i) => ({ code: codes[i]?.short_code, id: d.id, type: d.type, title: d.title, why: d.why, effect: d.effect, scope: d.scope, revertible: d.revertible, agent: d.agent.title, action: codes[i]?.action, input: codes[i]?.input, estimatedCost: codes[i]?.estimated_cost ?? null, expires: d.expires_at })))
        }
        if (req.method === 'POST' && url.pathname === '/api/decide') {
          const b = JSON.parse((await body(req)) || '{}') as { code?: string; action?: string; note?: string }
          const ap = b.code ? await core.findPendingApproval(String(b.code)) : null
          if (!ap) return json(404, { ok: false, message: 'not found' })
          const action = b.action === 'approve' ? 'approve' : b.action === 'revise' ? 'revise' : 'reject'
          return json(200, await decide(core, ap.id, action, String(b.note ?? ''), o.owner))
        }
        if (req.method === 'POST' && url.pathname === '/api/ask' && o.onAsk) {
          const b = JSON.parse((await body(req)) || '{}') as { text?: string }
          const text = String(b.text ?? '').trim()
          if (!text) return json(400, { ok: false })
          return json(200, { ok: true, ...(await o.onAsk(text.slice(0, 4000))) })
        }
        if (req.method === 'GET' && url.pathname === '/api/doctor' && o.doctor) return json(200, await o.doctor())
        if (req.method === 'GET' && url.pathname === '/api/asks') {
          const rows = await core.store.listTasks({ type: 'owner_chat', limit: 20, order: 'created_desc' })
          // 團隊實際回覆的內容：這張任務與它拆出去的子任務底下的留言（chat_task）
          const chatOf = (t: { payload?: unknown }) => (((t.payload ?? {}) as { chat?: { by?: string; text?: string; at?: string }[] }).chat ?? []).filter((c) => c.text)
          const out = []
          for (const r of rows) {
            const kids = await core.store.listTasks({ parentTaskId: r.id, limit: 20 })
            const replies = [...chatOf(r), ...kids.flatMap(chatOf)].sort((a, b) => String(a.at).localeCompare(String(b.at))).map((c) => ({ by: core.getRole(c.by ?? '')?.title ?? c.by ?? '', text: c.text! }))
            out.push({ id: r.id, title: r.title, assignee: core.getRole(r.assignee)?.title ?? r.assignee, status: r.status, result: (r.result as { summary?: string; error?: string } | null)?.summary ?? (r.result as { error?: string } | null)?.error ?? null, replies })
          }
          return json(200, out)
        }
        return json(404, { ok: false })
      }
      // 第一次：一次性 token 換 cookie
      if (req.method === 'GET' && url.searchParams.has('t')) {
        if (!same(url.searchParams.get('t') ?? '', token)) { res.writeHead(403).end(t('denied')); return }
        res.writeHead(302, { 'set-cookie': `aiteam=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`, location: '/' }).end()
        return
      }
      if (!cookieOk(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end(t('denied')); return }
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(await page())
        return
      }
      if (req.method === 'POST' && url.pathname === '/decide') {
        const origin = req.headers.origin
        if (origin && origin !== `http://${req.headers.host}`) { res.writeHead(403).end(); return }
        const f = new URLSearchParams(await body(req))
        const action = f.get('action') === 'approve' ? 'approve' : 'reject'
        await decide(o.core, f.get('id') ?? '', action, f.get('note') ?? '', o.owner)
        res.writeHead(303, { location: '/' }).end()
        return
      }
      res.writeHead(404).end()
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(String((e as Error).message).slice(0, 200))
    }
  })
  const port = await new Promise<number>((ok, bad) => {
    server.once('error', bad)
    server.listen(o.port ?? 0, host, () => { const a = server.address(); ok(typeof a === 'object' && a ? a.port : 0) })
  })
  return { server, url: `http://${host}:${port}/?t=${token}`, port }
}
