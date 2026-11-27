import { HubError, type Account, type AuditRow, type Floor, type HubStore, type Pair, type Project, type SessionRow, type SetupTokenRow, type ThrottleRow } from './types'

/** 記憶體版（測試用）：唯一限制跟 migration 一樣 */
export class MemoryHubStore implements HubStore {
  projects = new Map<string, Project>()
  floors = new Map<string, Floor>()
  accounts = new Map<number, Account>()
  sessions = new Map<string, SessionRow>()
  setupTokens = new Map<string, SetupTokenRow>()
  throttle = new Map<string, ThrottleRow>()
  access: Pair[] = []
  deciders: Pair[] = []
  logs: AuditRow[] = []
  private seq = 0
  clock: () => Date = () => new Date()

  async listProjects() { return [...this.projects.values()].map((p) => ({ ...p })) }
  async getProject(key: string) { const p = this.projects.get(key); return p ? { ...p } : null }
  async insertProject(p: Omit<Project, 'created_at'>) {
    if (this.projects.has(p.key)) throw new HubError('conflict', '專案代號已經有了')
    const row = { ...p, created_at: this.clock().toISOString() }
    this.projects.set(p.key, row)
    return { ...row }
  }
  async updateProject(key: string, patch: Partial<Project>) {
    const p = this.projects.get(key); if (!p) throw new HubError('not_found', '找不到這個專案')
    this.projects.set(key, { ...p, ...patch, key })
  }

  private checkFloor(f: Floor, self?: string) {
    for (const o of this.floors.values()) {
      if (o.key === self) continue
      if (f.active && o.active && o.floor_no === f.floor_no) throw new HubError('conflict', '樓層號已被用')
      if (f.project_key && o.project_key === f.project_key) throw new HubError('conflict', '這個專案已經有一層樓')
    }
    if (f.project_key && !this.projects.has(f.project_key)) throw new HubError('invalid', '找不到這個專案')
  }
  async listFloors() { return [...this.floors.values()].map((f) => ({ ...f })).sort((a, b) => b.floor_no - a.floor_no) }
  async getFloor(key: string) { const f = this.floors.get(key); return f ? { ...f } : null }
  async insertFloor(f: Floor) {
    if (this.floors.has(f.key)) throw new HubError('conflict', '代號已被用')
    this.checkFloor(f)
    this.floors.set(f.key, { ...f })
  }
  async updateFloor(key: string, patch: Partial<Floor>) {
    const f = this.floors.get(key); if (!f) throw new HubError('not_found', '找不到這個樓層')
    const next = { ...f, ...patch, key }
    this.checkFloor(next, key)
    this.floors.set(key, next)
  }

  async listAccounts() { return [...this.accounts.values()].map((a) => ({ ...a })).sort((a, b) => a.id - b.id) }
  async getAccount(id: number) { const a = this.accounts.get(id); return a ? { ...a } : null }
  async getAccountByUsername(u: string) { const a = [...this.accounts.values()].find((x) => x.username === u); return a ? { ...a } : null }
  async insertAccount(a: Omit<Account, 'id' | 'last_login_at'>) {
    if ([...this.accounts.values()].some((x) => x.username === a.username)) throw new HubError('conflict', '帳號已經有了')
    const row: Account = { ...a, id: ++this.seq, last_login_at: null }
    this.accounts.set(row.id, row)
    return { ...row }
  }
  async updateAccount(id: number, patch: Partial<Account>) {
    const a = this.accounts.get(id); if (!a) throw new HubError('not_found', '找不到這個帳號')
    this.accounts.set(id, { ...a, ...patch, id, username: a.username })
  }

  async insertSession(s: SessionRow) { this.sessions.set(s.token_hash, { ...s }) }
  async getSession(h: string) { const s = this.sessions.get(h); return s ? { ...s } : null }
  async revokeSession(h: string, at: string) { const s = this.sessions.get(h); if (s && !s.revoked_at) s.revoked_at = at }
  async revokeAccountSessions(id: number, at: string) { for (const s of this.sessions.values()) if (s.account_id === id && !s.revoked_at) s.revoked_at = at }

  async insertSetupToken(t: SetupTokenRow) { this.setupTokens.set(t.token_hash, { ...t }) }
  async consumeSetupToken(h: string, at: string) {
    const t = this.setupTokens.get(h)
    if (!t || t.used_at || Date.parse(t.expires_at) <= Date.parse(at)) return null
    t.used_at = at
    return { ...t }
  }
  async revokeSetupTokens(id: number, at: string) { for (const t of this.setupTokens.values()) if (t.account_id === id && !t.used_at) t.used_at = at }

  async getThrottle(k: string) { const t = this.throttle.get(k); return t ? { ...t } : null }
  async putThrottle(r: ThrottleRow) { this.throttle.set(r.key, { ...r }) }
  async deleteThrottle(k: string) { this.throttle.delete(k) }

  async listAccess() { return this.access.map((p) => ({ ...p })) }
  async setAccess(id: number, fk: string, allow: boolean) {
    this.access = this.access.filter((p) => !(p.account_id === id && p.floor_key === fk))
    if (allow) this.access.push({ account_id: id, floor_key: fk })
  }
  async listDeciders() { return this.deciders.map((p) => ({ ...p })) }
  async setDecider(id: number, fk: string, on: boolean) {
    this.deciders = this.deciders.filter((p) => !(p.account_id === id && p.floor_key === fk))
    if (on) this.deciders.push({ account_id: id, floor_key: fk })
  }

  async audit(r: AuditRow) { this.logs.push({ ...r, id: this.logs.length + 1, at: r.at ?? this.clock().toISOString() }) }
  async listAudit(limit: number) { return [...this.logs].reverse().slice(0, limit) }
}
