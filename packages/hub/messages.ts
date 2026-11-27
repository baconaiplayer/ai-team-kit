/**
 * office-hub 給人看的字（zh-TW／en）。寫法見 packages/core/i18n。
 *
 * 錯誤訊息：程式裡一律丟 zh-TW 那句（HubError、測試、稽核都認這句），要回給人的時候（HTTP、指令列）用 hubErrorText 換成那個人的語言。
 * 語言從哪裡來：HTTP＝HttpOptions.locale（HUB_LANG／AITEAM_LANG）→ 瀏覽器的 Accept-Language → zh-TW；指令列＝getLocale()。
 */
import { defineMessages, normalizeLocale, tr, type Locale } from '../core/i18n'
import { FLOOR_MAX, FLOOR_MIN, LOGIN_FAILED_MESSAGE, LOGIN_LOCKED_MESSAGE, PASSWORD_MIN } from './rules'

/** HubError 與 HTTP 回的錯誤（zh-TW 那句就是程式裡丟的那句） */
export const HUB_ERRORS = defineMessages({
  loginFailed: { 'zh-TW': LOGIN_FAILED_MESSAGE, en: 'Wrong username or password' },
  loginLocked: { 'zh-TW': LOGIN_LOCKED_MESSAGE, en: 'Too many failed sign-ins, try again in 15 minutes' },
  projectExists: { 'zh-TW': '專案代號已經有了', en: 'That project key already exists' },
  projectNotFound: { 'zh-TW': '找不到這個專案', en: 'Project not found' },
  projectNotFoundRegister: { 'zh-TW': '找不到這個專案（要先登記專案）', en: 'Project not found (register the project first)' },
  floorNoTaken: { 'zh-TW': '樓層號已被用', en: 'That floor number is taken' },
  projectHasFloor: { 'zh-TW': '這個專案已經有一層樓', en: 'This project already has a floor' },
  keyTaken: { 'zh-TW': '代號已被用', en: 'That key is taken' },
  floorNotFound: { 'zh-TW': '找不到這個樓層', en: 'Floor not found' },
  accountExists: { 'zh-TW': '帳號已經有了', en: 'That account already exists' },
  accountNotFound: { 'zh-TW': '找不到這個帳號', en: 'Account not found' },
  fkMissing: { 'zh-TW': '關聯的資料不存在', en: 'Related record does not exist' },
  badField: { 'zh-TW': '欄位格式不對', en: 'A field has the wrong format' },
  rowNotFound: { 'zh-TW': '找不到這筆資料', en: 'Record not found' },
  linkInvalid: { 'zh-TW': '連結無效或已經用過，請找管理員重新產生', en: 'This link is invalid or already used; ask an admin for a new one' },
  accountDisabled: { 'zh-TW': '這個帳號已停用', en: 'This account is disabled' },
  superOnly: { 'zh-TW': '只有超管能改樓層與帳號', en: 'Only super admins can change floors and accounts' },
  floorProtected: { 'zh-TW': '這一層設成不能停用', en: 'This floor is set to never be disabled' },
  nothingToChange: { 'zh-TW': '沒有要改的欄位', en: 'Nothing to change' },
  usernameBad: { 'zh-TW': '帳號 2～40 字，小寫英數與 . _ -', en: 'Usernames are 2-40 characters: lowercase letters, digits and . _ -' },
  selfSuper: { 'zh-TW': '不能拿掉自己的超管或停用自己', en: "You can't remove your own super admin role or disable yourself" },
  lastSuper: { 'zh-TW': '至少要留一位超管', en: 'At least one super admin must remain' },
  deciderNeedsAccess: { 'zh-TW': '要先開放這一層給他，才能當決定人', en: 'Give them access to this floor first, then they can be its decider' },
  projectKeyBad: { 'zh-TW': '專案代號只能小寫英數與 - _', en: 'Project keys may only use lowercase letters, digits, - and _' },
  nameBad: { 'zh-TW': '名稱 1～30 字', en: 'Names are 1-30 characters' },
  endpointBad: { 'zh-TW': '端點要 http(s):// 開頭', en: 'The endpoint must start with http(s)://' },
  buildingFull: { 'zh-TW': '大樓沒有空的樓層了', en: 'The building has no free floors left' },
  pwShort: { 'zh-TW': `密碼至少 ${PASSWORD_MIN} 個字`, en: `Passwords need at least ${PASSWORD_MIN} characters` },
  pwLong: { 'zh-TW': '密碼太長', en: 'Password is too long' },
  pwSame: { 'zh-TW': '密碼不能全部同一個字', en: "A password can't be one repeated character" },
  keyBad: { 'zh-TW': '代號只能小寫英數與 - _', en: 'Keys may only use lowercase letters, digits, - and _' },
  floorRange: { 'zh-TW': `樓層要 ${FLOOR_MIN}～${FLOOR_MAX}`, en: `Floors go from ${FLOOR_MIN} to ${FLOOR_MAX}` },
  styleBad: { 'zh-TW': '風格只能小寫英數與 - _', en: 'Styles may only use lowercase letters, digits, - and _' },
  projectKeyFormat: { 'zh-TW': '專案代號格式不對', en: 'The project key has the wrong format' },
  tooLarge: { 'zh-TW': '內容太大', en: 'Request body is too large' },
  needJson: { 'zh-TW': '要 JSON', en: 'JSON required' },
  notFound: { 'zh-TW': '找不到', en: 'Not found' },
  badServiceKey: { 'zh-TW': '服務金鑰不對', en: 'Wrong service key' },
  relogin: { 'zh-TW': '請重新登入', en: 'Please sign in again' },
  useAdminPage: { 'zh-TW': '請從樓層管理畫面操作', en: 'Please use the floor admin page' },
  serverError: { 'zh-TW': '伺服器錯誤', en: 'Server error' },
  cipherVersion: { 'zh-TW': '看不懂的密文版本', en: 'Unknown ciphertext version' },
  cantReachHub: { 'zh-TW': '連不上樓層管理', en: "Can't reach the floor admin (office-hub)" },
})

type ErrKey = keyof typeof HUB_ERRORS
const BY_ZH = new Map<string, ErrKey>(Object.entries(HUB_ERRORS).map(([k, v]) => [v['zh-TW'] as string, k as ErrKey]))

/** 程式丟的那句（zh-TW）→ 那個語言；認不得的原樣回 */
export function hubErrorText(message: string, locale: Locale = 'zh-TW'): string {
  if (locale === 'zh-TW') return message
  const k = BY_ZH.get(message)
  return k ? tr(HUB_ERRORS, locale)(k) : message
}

/** HTTP 用哪個語言：設定的 → Accept-Language 第一個認得的 → zh-TW */
export function localeFromAcceptLanguage(header: string | string[] | undefined): Locale | null {
  const h = Array.isArray(header) ? header.join(',') : header ?? ''
  for (const part of h.split(',')) {
    const l = normalizeLocale(part.split(';')[0].trim())
    if (l) return l
  }
  return null
}

/** 開發者看的錯（設定錯、檔案壞） */
export const HUB_DEV = defineMessages({
  secretShort: { 'zh-TW': (v: { n: number }) => `hub 主金鑰至少 ${v.n} 字（HUB_SECRET）`, en: (v: { n: number }) => `The hub master key needs at least ${v.n} characters (HUB_SECRET)` },
  schemaBadNamed: { 'zh-TW': (v: { s: string }) => `schema 名稱不合法：${v.s}`, en: (v: { s: string }) => `Invalid schema name: ${v.s}` },
  schemaBad: { 'zh-TW': 'schema 名稱不合法', en: 'Invalid schema name' },
  migChanged: { 'zh-TW': (v: { f: string }) => `${v.f} 已經跑過但內容被改了`, en: (v: { f: string }) => `${v.f} was already applied but its content has changed` },
  migFailed: { 'zh-TW': (v: { f: string; e: string }) => `${v.f} 失敗：${v.e}`, en: (v: { f: string; e: string }) => `${v.f} failed: ${v.e}` },
  tableBad: { 'zh-TW': (v: { t: string }) => `表名不合法：${v.t}`, en: (v: { t: string }) => `Invalid table name: ${v.t}` },
  needSourceUrl: { 'zh-TW': (v: { env: string }) => `要設 ${v.env}（來源資料庫連線，只讀）`, en: (v: { env: string }) => `Set ${v.env} (source database connection, read-only)` },
  hostnameBad: { 'zh-TW': (v: { h: string }) => `hostname 不合法：${v.h}`, en: (v: { h: string }) => `Invalid hostname: ${v.h}` },
  tunnelBad: { 'zh-TW': 'tunnel-id 不合法', en: 'Invalid tunnel-id' },
  hubStatus: { 'zh-TW': (v: { s: number }) => `hub 回 ${v.s}`, en: (v: { s: number }) => `hub returned ${v.s}` },
})

/** 匯入檔的注意事項、匯入結果的略過原因 */
export const HUB_IMPORT = defineMessages({
  noSourceAccount: { 'zh-TW': (v: { u: string }) => `來源找不到帳號：${v.u}`, en: (v: { u: string }) => `Account not found in the source: ${v.u}` },
  usernameRejected: { 'zh-TW': (v: { u: string }) => `帳號格式 hub 不收：${v.u}`, en: (v: { u: string }) => `The hub does not accept this username format: ${v.u}` },
  sourceInactive: {
    'zh-TW': (v: { u: string }) => `來源帳號不是啟用中：${v.u}（照樣匯入，hub 那邊是啟用）`,
    en: (v: { u: string }) => `Source account is not active: ${v.u} (imported anyway; it is active in the hub)`,
  },
  noAccounts: { 'zh-TW': (v: { env: string }) => `沒有要帶的帳號（設 ${v.env}）`, en: (v: { env: string }) => `No accounts to bring over (set ${v.env})` },
  projectExists: { 'zh-TW': (v: { k: string }) => `專案已經有：${v.k}`, en: (v: { k: string }) => `Project already exists: ${v.k}` },
  floorExists: { 'zh-TW': (v: { k: string }) => `樓層已經有：${v.k}`, en: (v: { k: string }) => `Floor already exists: ${v.k}` },
  accountExists: { 'zh-TW': (v: { k: string }) => `帳號已經有：${v.k}`, en: (v: { k: string }) => `Account already exists: ${v.k}` },
})

/** office-hub setup 的說明 */
export const HUB_SETUP = defineMessages({
  envCreated: {
    'zh-TW': (v: { f: string }) => `建好 ${v.f}：記得填 HUB_DATABASE_URL；HUB_CLIENT_KEY 要給辦公室伺服器那邊設同一把`,
    en: (v: { f: string }) => `Created ${v.f}: remember to fill in HUB_DATABASE_URL; set the same HUB_CLIENT_KEY on the office server`,
  },
  envExists: { 'zh-TW': (v: { f: string }) => `${v.f} 已經有，不動`, en: (v: { f: string }) => `${v.f} already exists, left as is` },
  unit: { 'zh-TW': 'AI 團隊 office-hub（辦公室樓層管理）', en: 'AI team office-hub (office floor admin)' },
  linger: { 'zh-TW': '沒登入也要跑（伺服器、雲端主機）：loginctl enable-linger $USER', en: 'To run without being logged in (server, cloud VM): loginctl enable-linger $USER' },
  migrateFirst: { 'zh-TW': (v: { f: string }) => `先在 ${v.f} 填好 HUB_DATABASE_URL`, en: (v: { f: string }) => `fill in HUB_DATABASE_URL in ${v.f} first` },
  tunnel: { 'zh-TW': '對外網址（hub 本身只聽 127.0.0.1）', en: 'public URL (the hub itself only listens on 127.0.0.1)' },
})

/** office-hub 指令列 */
export const HUB_CLI = defineMessages({
  needDbUrl: { 'zh-TW': '要設 HUB_DATABASE_URL（放工作主機的金鑰檔，不進 repo）；只想試跑設 HUB_STORE=memory', en: 'Set HUB_DATABASE_URL (in the work machine\'s key file, not in the repo); for a trial run set HUB_STORE=memory' },
  needSecret: { 'zh-TW': '要設 HUB_SECRET（至少 32 字）', en: 'Set HUB_SECRET (at least 32 characters)' },
  needServiceKey: { 'zh-TW': '要設 HUB_SERVICE_KEY（至少 24 字）', en: 'Set HUB_SERVICE_KEY (at least 24 characters)' },
  needDb: { 'zh-TW': '要設 HUB_DATABASE_URL', en: 'Set HUB_DATABASE_URL' },
  started: { 'zh-TW': (v: { url: string }) => `office-hub 啟動：${v.url}`, en: (v: { url: string }) => `office-hub started: ${v.url}` },
  migDry: { 'zh-TW': (v: { n: number; list: string }) => `有 ${v.n} 支：${v.list}`, en: (v: { n: number; list: string }) => `${v.n} migrations: ${v.list}` },
  migRan: { 'zh-TW': (v: { list: string }) => `跑了：${v.list || '（沒有新的）'}`, en: (v: { list: string }) => `Applied: ${v.list || '(nothing new)'}` },
  usageBootstrap: { 'zh-TW': '用法：office-hub bootstrap <帳號> [暱稱]', en: 'Usage: office-hub bootstrap <username> [nickname]' },
  superExists: { 'zh-TW': '已經有超管了，請登入畫面新增帳號', en: 'A super admin already exists; add accounts from the admin page' },
  firstSuper: { 'zh-TW': (v: { u: string }) => `第一位超管：${v.u}`, en: (v: { u: string }) => `First super admin: ${v.u}` },
  setupLinkOnce: { 'zh-TW': (v: { url: string }) => `一次性設定密碼連結（只顯示這一次）：${v.url}`, en: (v: { url: string }) => `One-time password setup link (shown only once): ${v.url}` },
  usageImportRead: { 'zh-TW': '用法：office-hub import-read <設定檔> <輸出檔>', en: 'Usage: office-hub import-read <config file> <output file>' },
  importFile: {
    'zh-TW': (v: { f: string; floors: number; projects: number; accounts: number }) => `匯入檔：${v.f}（樓層 ${v.floors}、專案 ${v.projects}、帳號 ${v.accounts}）`,
    en: (v: { f: string; floors: number; projects: number; accounts: number }) => `Import file: ${v.f} (${v.floors} floors, ${v.projects} projects, ${v.accounts} accounts)`,
  },
  note: { 'zh-TW': (v: { s: string }) => `注意：${v.s}`, en: (v: { s: string }) => `Note: ${v.s}` },
  superTag: { 'zh-TW': '（超管）', en: ' (super admin)' },
  none: { 'zh-TW': '無', en: 'none' },
  dryRun: {
    'zh-TW': (v: { floors: string; accounts: string; deciders: string }) => `乾跑：樓層 ${v.floors}；帳號 ${v.accounts}；決定人 ${v.deciders}`,
    en: (v: { floors: string; accounts: string; deciders: string }) => `Dry run: floors ${v.floors}; accounts ${v.accounts}; deciders ${v.deciders}`,
  },
  applyHint: { 'zh-TW': '加 --apply 才寫進 hub（帳號沒有密碼，每人一個一次性設定連結）', en: 'Add --apply to write to the hub (accounts get no password, each gets a one-time setup link)' },
  imported: {
    'zh-TW': (v: { projects: string; floors: string }) => `建了專案 ${v.projects}、樓層 ${v.floors}`,
    en: (v: { projects: string; floors: string }) => `Created projects ${v.projects}, floors ${v.floors}`,
  },
  skipped: { 'zh-TW': (v: { s: string }) => `略過：${v.s}`, en: (v: { s: string }) => `Skipped: ${v.s}` },
  accountLink: { 'zh-TW': (v: { u: string; url: string; at: string }) => `${v.u}：${v.url}（${v.at} 前）`, en: (v: { u: string; url: string; at: string }) => `${v.u}: ${v.url} (until ${v.at})` },
  floorSecret: {
    'zh-TW': (v: { k: string; s: string }) => `專案 ${v.k} 的樓層金鑰（只顯示這一次，放那個專案的金鑰檔 HUB_FLOOR_SECRET）：${v.s}`,
    en: (v: { k: string; s: string }) => `Floor key for project ${v.k} (shown only once; put it in that project's key file as HUB_FLOOR_SECRET): ${v.s}`,
  },
  setupHead: {
    'zh-TW': (v: { apply: boolean }) => `== office-hub 安裝準備${v.apply ? '（動手）' : '（乾跑，加 --apply 才寫）'} ==`,
    en: (v: { apply: boolean }) => `== office-hub install prep${v.apply ? ' (applying)' : ' (dry run, add --apply to write)'} ==`,
  },
  setupNext: { 'zh-TW': '接下來（要老闆說才裝）：', en: 'Next (install only when the owner says so):' },
  usage: { 'zh-TW': '用法：office-hub setup｜serve｜migrate｜bootstrap｜setup-link｜import-read｜import（說明在 packages/hub/cli.ts 檔頭）', en: 'Usage: office-hub setup|serve|migrate|bootstrap|setup-link|import-read|import (details at the top of packages/hub/cli.ts)' },
  error: { 'zh-TW': (v: { m: string }) => `錯誤：${v.m}`, en: (v: { m: string }) => `Error: ${v.m}` },
})

/** 畫面（瀏覽器端用的字，整包塞進頁面） */
export const HUB_UI = defineMessages({
  adminTitle: { 'zh-TW': '樓層管理', en: 'Floor admin' },
  adminH1: { 'zh-TW': '辦公室樓層管理', en: 'Office floor admin' },
  setupTitle: { 'zh-TW': '設定密碼', en: 'Set password' },
  newPw: { 'zh-TW': `新密碼（至少 ${PASSWORD_MIN} 個字）`, en: `New password (at least ${PASSWORD_MIN} characters)` },
  againPw: { 'zh-TW': '再輸入一次', en: 'Type it again' },
  setBtn: { 'zh-TW': '設定', en: 'Set' },
  err: { 'zh-TW': '錯誤 ', en: 'Error ' },
  superTag: { 'zh-TW': '（超管）', en: ' (super admin)' },
  logout: { 'zh-TW': '登出', en: 'Sign out' },
  loginTitle: { 'zh-TW': '登入樓層管理', en: 'Sign in to floor admin' },
  username: { 'zh-TW': '帳號', en: 'Username' },
  password: { 'zh-TW': '密碼', en: 'Password' },
  login: { 'zh-TW': '登入', en: 'Sign in' },
  myFloors: { 'zh-TW': '你能進的樓層', en: 'Floors you can enter' },
  floor: { 'zh-TW': '樓層', en: 'Floor' },
  floors: { 'zh-TW': '樓層', en: 'Floors' },
  name: { 'zh-TW': '名稱', en: 'Name' },
  decider: { 'zh-TW': '決定人', en: 'Decider' },
  sep: { 'zh-TW': '、', en: ', ' },
  noProject: { 'zh-TW': '（不接）', en: '(none)' },
  cantDisable: { 'zh-TW': '這一層不能停用', en: 'This floor cannot be disabled' },
  activeLbl: { 'zh-TW': ' 啟用', en: ' Active' },
  noPw: { 'zh-TW': '・還沒設密碼', en: ' · no password yet' },
  superLbl: { 'zh-TW': ' 超管', en: ' Super admin' },
  superAll: { 'zh-TW': '超管一律可進', en: 'Super admins can enter every floor' },
  setupLink: { 'zh-TW': '設定密碼連結', en: 'Password setup link' },
  disable: { 'zh-TW': '停用', en: 'Disable' },
  enable: { 'zh-TW': '啟用', en: 'Enable' },
  key: { 'zh-TW': '代號', en: 'Key' },
  style: { 'zh-TW': '風格', en: 'Style' },
  project: { 'zh-TW': '接哪個專案', en: 'Project' },
  status: { 'zh-TW': '狀態', en: 'Status' },
  keyPh: { 'zh-TW': '代號（小寫英數）', en: 'Key (lowercase a-z, 0-9)' },
  floorNo: { 'zh-TW': '樓號', en: 'Floor no.' },
  addFloor: { 'zh-TW': '新增樓層', en: 'Add floor' },
  accessTitle: { 'zh-TW': '帳號 × 樓層', en: 'Accounts × floors' },
  accessHelp: {
    'zh-TW': '勾＝能進那一層；★＝那一層的決定人（要先能進）。超管一律能進所有樓層。',
    en: 'Checked = can enter that floor; ★ = decider for that floor (needs access first). Super admins can enter every floor.',
  },
  account: { 'zh-TW': '帳號', en: 'Account' },
  superCol: { 'zh-TW': '超管', en: 'Super admin' },
  userPh: { 'zh-TW': '帳號（小寫英數）', en: 'Username (lowercase a-z, 0-9)' },
  nickname: { 'zh-TW': '暱稱', en: 'Nickname' },
  addAccount: { 'zh-TW': '新增帳號', en: 'Add account' },
  audit: { 'zh-TW': '稽核紀錄', en: 'Audit log' },
  loading: { 'zh-TW': '載入中…', en: 'Loading…' },
  saved: { 'zh-TW': '已儲存', en: 'Saved' },
  linkA: { 'zh-TW': '一次性設定密碼連結（只顯示這一次，', en: 'One-time password setup link (shown only once, valid until ' },
  linkB: { 'zh-TW': ' 前有效）：', en: '):' },
  mismatch: { 'zh-TW': '兩次密碼不一樣', en: "The two passwords don't match" },
  setupFailed: { 'zh-TW': '設定失敗', en: 'Setup failed' },
  setupDone: { 'zh-TW': '設定好了', en: 'All set' },
  canLoginA: { 'zh-TW': '帳號 ', en: 'Account ' },
  canLoginB: { 'zh-TW': ' 可以登入了。', en: ' can sign in now.' },
  goLogin: { 'zh-TW': '去登入', en: 'Go to sign in' },
})

/** 整包給瀏覽器（key → 那個語言的字） */
export function uiStrings(locale: Locale): Record<string, string> {
  const t = tr(HUB_UI, locale)
  return Object.fromEntries(Object.keys(HUB_UI).map((k) => [k, t(k as keyof typeof HUB_UI)]))
}
