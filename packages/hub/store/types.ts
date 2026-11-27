/**
 * office-hub 的資料介面。記憶體版（測試）與 Postgres 版（工作主機本機）實作同一份。
 * 衝突（帳號重複、代號重複、啟用中樓號重複、專案已有樓層）一律丟 HubError('conflict')。
 */
export interface Project {
  key: string
  name: string
  endpoint: string | null
  floor_secret_enc: string | null
  source: 'manual' | 'register' | 'import'
  active: boolean
  created_at: string
}

export interface Floor {
  key: string
  name: string
  floor_no: number
  style: string
  project_key: string | null
  active: boolean
  protected: boolean
}

export interface Account {
  id: number
  username: string
  nickname: string | null
  password_hash: string | null
  is_super: boolean
  status: 'active' | 'disabled'
  source: 'manual' | 'import'
  last_login_at: string | null
}

export interface SessionRow { token_hash: string; account_id: number; expires_at: string; revoked_at: string | null; ip_hash: string | null }
export interface SetupTokenRow { token_hash: string; account_id: number; expires_at: string; used_at: string | null; created_by: string }
export interface ThrottleRow { key: string; fails: number; window_start: string; locked_until: string | null }
export interface AuditRow { id?: number; at?: string; actor: string; action: string; target: string | null; detail: Record<string, unknown>; ip_hash: string | null }
export interface Pair { account_id: number; floor_key: string }

export class HubError extends Error {
  constructor(public code: 'conflict' | 'not_found' | 'invalid' | 'forbidden' | 'unauthorized' | 'locked', message: string) { super(message) }
}

export interface HubStore {
  listProjects(): Promise<Project[]>
  getProject(key: string): Promise<Project | null>
  insertProject(p: Omit<Project, 'created_at'>): Promise<Project>
  updateProject(key: string, patch: Partial<Omit<Project, 'key' | 'created_at'>>): Promise<void>

  listFloors(): Promise<Floor[]>
  getFloor(key: string): Promise<Floor | null>
  insertFloor(f: Floor): Promise<void>
  updateFloor(key: string, patch: Partial<Omit<Floor, 'key'>>): Promise<void>

  listAccounts(): Promise<Account[]>
  getAccount(id: number): Promise<Account | null>
  getAccountByUsername(username: string): Promise<Account | null>
  insertAccount(a: Omit<Account, 'id' | 'last_login_at'>): Promise<Account>
  updateAccount(id: number, patch: Partial<Omit<Account, 'id' | 'username'>>): Promise<void>

  insertSession(s: SessionRow): Promise<void>
  getSession(tokenHash: string): Promise<SessionRow | null>
  revokeSession(tokenHash: string, at: string): Promise<void>
  revokeAccountSessions(accountId: number, at: string): Promise<void>

  insertSetupToken(t: SetupTokenRow): Promise<void>
  /** 原子：還沒用過、還沒過期的才回，同時標 used_at */
  consumeSetupToken(tokenHash: string, at: string): Promise<SetupTokenRow | null>
  revokeSetupTokens(accountId: number, at: string): Promise<void>

  getThrottle(key: string): Promise<ThrottleRow | null>
  putThrottle(row: ThrottleRow): Promise<void>
  deleteThrottle(key: string): Promise<void>

  listAccess(): Promise<Pair[]>
  setAccess(accountId: number, floorKey: string, allow: boolean): Promise<void>
  listDeciders(): Promise<Pair[]>
  setDecider(accountId: number, floorKey: string, on: boolean): Promise<void>

  audit(row: AuditRow): Promise<void>
  listAudit(limit: number): Promise<AuditRow[]>
}
