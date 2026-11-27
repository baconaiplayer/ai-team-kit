/** 指令列（doctor、init、schedule、export-team、主選單）給人看的字（zh-TW／en）。寫法見 ../i18n */
import { defineMessages } from '../i18n'

type N = { n: number }
type L = { list: string }

/** 列表分隔：zh「、」en「, 」 */
export const SEP = { 'zh-TW': '、', en: ', ' } as const
/** 句子分隔：zh「；」en「; 」 */
export const SEMI = { 'zh-TW': '；', en: '; ' } as const

// ─────────── doctor ───────────
export const DOCTOR = defineMessages({
  flagsName: { 'zh-TW': '開關列都在', en: 'All flag rows exist' },
  flagsMissing: { 'zh-TW': (v: N & L) => `缺 ${v.n} 個：${v.list}`, en: (v: N & L) => `${v.n} missing: ${v.list}` },
  flagsOk: { 'zh-TW': (v: N) => `${v.n} 個都在`, en: (v: N) => `all ${v.n} present` },
  flagsFix: { 'zh-TW': '跑一次 agents:sync（會補開關列）', en: 'Run agents:sync once (it adds the missing flag rows)' },
  migName: { 'zh-TW': 'migration 都登記', en: 'All migrations recorded' },
  migNotRun: { 'zh-TW': (v: L) => `還沒跑：${v.list}`, en: (v: L) => `not run yet: ${v.list}` },
  migChanged: { 'zh-TW': (v: L) => `內容跟登記的不一樣：${v.list}`, en: (v: L) => `content differs from what was recorded: ${v.list}` },
  migOk: { 'zh-TW': (v: N) => `${v.n} 支都跑過`, en: (v: N) => `all ${v.n} applied` },
  migChangedFix: { 'zh-TW': 'migration 只加不改：改回原樣，要改請開新檔', en: 'Migrations are add-only: restore the original and put changes in a new file' },
  hbName: { 'zh-TW': '地端工人有心跳', en: 'Local worker heartbeat' },
  hbLast: { 'zh-TW': (v: N) => `最後一次 ${v.n} 分鐘前`, en: (v: N) => `last seen ${v.n} min ago` },
  hbNever: { 'zh-TW': '從來沒有回報過', en: 'never reported' },
  hbFix: {
    'zh-TW': '看工作主機上的背景排程有沒有在跑（macOS：launchctl list | grep 專案代號；Linux：systemctl --user list-timers 或 crontab -l；Windows：工作排程器）',
    en: 'Check that the background schedule is running on the work machine (macOS: launchctl list | grep <project key>; Linux: systemctl --user list-timers or crontab -l; Windows: Task Scheduler)',
  },
  dutyName: { 'zh-TW': '排程都在跑', en: 'Scheduled jobs running' },
  dutyOk: { 'zh-TW': (v: N) => `${v.n} 支都正常`, en: (v: N) => `all ${v.n} healthy` },
  dutyFix: { 'zh-TW': '照職責總表找負責人；收件匣會自動開單', en: 'Find the owner in the duty table; the inbox opens a ticket automatically' },
  keysName: { 'zh-TW': '環境沒有付費 API 金鑰', en: 'No paid API keys in the environment' },
  keysSet: { 'zh-TW': (v: L) => `有設：${v.list}（這個專案只准訂閱）`, en: (v: L) => `set: ${v.list} (this project is subscription-only)` },
  keysNone: { 'zh-TW': '只准訂閱，沒有付費金鑰', en: 'subscription-only, no paid keys' },
  keysFix: {
    'zh-TW': '從工作主機的金鑰檔與 shell 設定拿掉（要退 API 得老闆點頭），或把 aiPolicy.subscriptionOnly 關掉',
    en: 'Remove them from the key file and shell profile on the work machine (going back to the API needs the owner\'s OK), or turn off aiPolicy.subscriptionOnly',
  },
  aiName: { 'zh-TW': 'AI 金鑰', en: 'AI keys' },
  aiHave: { 'zh-TW': (v: { providers: string; keys: string }) => `有金鑰的：${v.providers}（${v.keys}）`, en: (v: { providers: string; keys: string }) => `keys for: ${v.providers} (${v.keys})` },
  aiNone: { 'zh-TW': '沒有付費 API 金鑰（走訂閱或本機模型）', en: 'no paid API keys (using a subscription or local models)' },
  manName: { 'zh-TW': '模組管的檔沒被改', en: 'Kit-managed files unchanged' },
  manChanged: { 'zh-TW': (v: L) => `被改過：${v.list}`, en: (v: L) => `changed: ${v.list}` },
  manOk: { 'zh-TW': (v: N) => `${v.n} 支都是模組版本`, en: (v: N) => `all ${v.n} match the kit version` },
  manFix: { 'zh-TW': '專案的改動移到專案自己的檔；要改模組就照教訓流程搬進模組', en: 'Move project changes into the project\'s own files; to change the kit, follow the lessons process' },
  decName: { 'zh-TW': '決定紀錄格式都對', en: 'Decision records well-formed' },
  decOk: { 'zh-TW': (v: { n: number; m: number }) => `${v.n} 則有效、${v.m} 則被取代`, en: (v: { n: number; m: number }) => `${v.n} active, ${v.m} superseded` },
  decFix: { 'zh-TW': '照 decisions/README.md 的格式補齊', en: 'Fill them in using the format in decisions/README.md' },
  green: { 'zh-TW': '綠', en: 'OK ' },
  red: { 'zh-TW': '紅', en: 'RED' },
  fix: { 'zh-TW': '修法：', en: 'Fix: ' },
  allGreen: { 'zh-TW': '全綠', en: 'All green' },
  someRed: { 'zh-TW': '有紅燈', en: 'Some checks are red' },
})

// ─────────── init ───────────
export const INIT = defineMessages({
  pack_general: { 'zh-TW': '一般（最小班底）', en: 'General (minimal team)' },
  pack_software: { 'zh-TW': '軟體／網站', en: 'Software / website' },
  pack_ecommerce: { 'zh-TW': '電商／網路商店', en: 'E-commerce / online store' },
  pack_content: { 'zh-TW': '內容／自媒體', en: 'Content / creator' },
  pack_services: { 'zh-TW': '服務業（餐飲、顧問、工作室…）', en: 'Services (food, consulting, studio…)' },
  nameLabel: { 'zh-TW': '名稱', en: 'Name' },
  purposeLabel: { 'zh-TW': '用途', en: 'Purpose' },
  textEmpty: { 'zh-TW': (v: { label: string }) => `${v.label}不能空白`, en: (v: { label: string }) => `${v.label} can't be empty` },
  textCtrl: { 'zh-TW': (v: { label: string }) => `${v.label}不能有換行或控制字元`, en: (v: { label: string }) => `${v.label} can't contain line breaks or control characters` },
  textBraces: { 'zh-TW': (v: { label: string }) => `${v.label}不能有 {{ 或 }}`, en: (v: { label: string }) => `${v.label} can't contain {{ or }}` },
  textMax: { 'zh-TW': (v: { label: string; max: number }) => `${v.label}最多 ${v.max} 字`, en: (v: { label: string; max: number }) => `${v.label} can be at most ${v.max} characters` },
  keyBad: {
    'zh-TW': (v: { key: string }) => `代號要小寫英數與連字號、英文字開頭（2～39 字）：${v.key}`,
    en: (v: { key: string }) => `The project key must be lowercase letters, digits and hyphens, starting with a letter (2-39 chars): ${v.key}`,
  },
  keyGuess: { 'zh-TW': '（猜不出來，用 --key 給）', en: '(could not guess one, pass --key)' },
  needDecider: { 'zh-TW': '至少要一位決定人（老闆的帳號）', en: 'At least one decider (the owner\'s account) is required' },
  deciderBad: { 'zh-TW': (v: { d: string }) => `決定人帳號只能英數與 _ . @ -：${v.d}`, en: (v: { d: string }) => `Decider accounts may only use letters, digits and _ . @ -: ${v.d}` },
  packBad: { 'zh-TW': (v: L) => `行業包只能 ${v.list}`, en: (v: L) => `Pack must be one of ${v.list}` },
  notifyBad: { 'zh-TW': (v: L) => `通知只能 ${v.list}`, en: (v: L) => `Notify must be one of ${v.list}` },
  aiBad: { 'zh-TW': (v: L) => `AI 只能 ${v.list}`, en: (v: L) => `AI must be one of ${v.list}` },
  dbBad: { 'zh-TW': '資料庫要是 postgres:// 連線字串', en: 'The database must be a postgres:// connection string' },
  roleMissing: { 'zh-TW': (v: { id: string }) => `行業包用到沒有的員工：${v.id}`, en: (v: { id: string }) => `The pack uses an agent that does not exist: ${v.id}` },
  agentsIndex: {
    'zh-TW': (v: { name: string; pack: string }) => `${v.name} 的 AI 團隊（行業包：${v.pack}）。要加人：從模組的 templates/agents/optional 複製一支進來、加進這裡，再跑 npm run agents:sync`,
    en: (v: { name: string; pack: string }) => `The AI team of ${v.name} (pack: ${v.pack}). To add someone: copy one from the kit's templates/agents/optional, add it here, then run npm run agents:sync`,
  },
  envHeader: { 'zh-TW': (v: { name: string }) => `# ${v.name} 的本機設定（不進 repo，權限只有自己）。`, en: (v: { name: string }) => `# Local settings for ${v.name} (not in the repo, readable only by you).` },
  envDb: {
    'zh-TW': '# AITEAM_DATABASE_URL=   ← 接資料庫時填 Postgres 連線字串（本機 Docker、Supabase、雲端 Postgres 都行）',
    en: '# AITEAM_DATABASE_URL=   <- fill in a Postgres connection string when you connect a database (local Docker, Supabase or any cloud Postgres)',
  },
  envEmail: { 'zh-TW': '# 寄信：照 aiteam.config.ts 的 notify 接你的寄信服務', en: '# Email: hook up your mail service in the notify setting of aiteam.config.ts' },
  envAiAuto: {
    'zh-TW': '# AI：自己找（登入的 CLI、本機 Ollama／LM Studio、下面填的任何一家 API 金鑰）；npx ai-team-kit ai detect 看結果',
    en: '# AI: detected automatically (logged-in CLIs, local Ollama / LM Studio, any API key filled in below); run npx ai-team-kit ai detect to see what was found',
  },
  commit: {
    'zh-TW': (v: { name: string; ver: string; pack: string }) => `開專案：${v.name}（ai-team-kit ${v.ver}，${v.pack}）`,
    en: (v: { name: string; ver: string; pack: string }) => `New project: ${v.name} (ai-team-kit ${v.ver}, ${v.pack})`,
  },
  nextDb: {
    'zh-TW': (v: { envFile: string; key: string }) => `資料庫：不用設定，用內建的（資料放在 ~/.ai-team-kit/${v.key}/db）；要用自己的 Postgres 再在 ${v.envFile} 填 AITEAM_DATABASE_URL`,
    en: (v: { envFile: string; key: string }) => `Database: nothing to set up, the built-in one is used (data in ~/.ai-team-kit/${v.key}/db); to use your own Postgres, set AITEAM_DATABASE_URL in ${v.envFile}`,
  },
  nextStart: {
    'zh-TW': 'npx ai-team-kit start --background（團隊在背景上班；npx ai-team-kit status 看狀況）',
    en: 'npx ai-team-kit start --background (the team works in the background; npx ai-team-kit status to check)',
  },
  nextAi: {
    'zh-TW': (v: { envFile: string }) => `AI：會自己找這台電腦能用的（npx ai-team-kit ai detect 看找到什麼）；要用付費 API 就把金鑰填在 ${v.envFile}；想固定模型看 ai/models.ts`,
    en: (v: { envFile: string }) => `AI: it finds what this computer can use by itself (npx ai-team-kit ai detect shows what was found); to use a paid API put the key in ${v.envFile}; to pin models see ai/models.ts`,
  },
  nextNotify: {
    'zh-TW': (v: { list: string; envFile: string }) => `手機通知（選用，${v.list}）：Telegram 最簡單，跟 @BotFather 要一個機器人 token，跑 npx ai-team-kit telegram setup --token <token>`,
    en: (v: { list: string; envFile: string }) => `Phone notifications (optional, ${v.list}): Telegram is easiest, get a bot token from @BotFather and run npx ai-team-kit telegram setup --token <token>`,
  },
  nextSchedule: {
    'zh-TW': (v: { file: string }) => `開機自動上班（選用，要老闆說才裝）：照 ${v.file}`,
    en: (v: { file: string }) => `Start automatically at boot (optional, install only when the owner says so): follow ${v.file}`,
  },
  askName: { 'zh-TW': '專案或店名：', en: 'Project or business name: ' },
  askDeciders: { 'zh-TW': '老闆（決定人）的帳號，逗號分隔（例 boss）：', en: 'Owner (decider) accounts, comma-separated (e.g. boss): ' },
  askPack: { 'zh-TW': (v: L) => `行業（${v.list}）[general]：`, en: (v: L) => `Industry (${v.list}) [general]: ` },
  askNotify: { 'zh-TW': (v: L) => `通知用哪個（${v.list}，可多選）[telegram]：`, en: (v: L) => `Notify via (${v.list}, several allowed) [telegram]: ` },
  askAi: { 'zh-TW': (v: L) => `AI 用哪家（auto＝自己找這台電腦有什麼，或 ${v.list}）[auto]：`, en: (v: L) => `Which AI (auto = find what this computer has, or ${v.list}) [auto]: ` },
  needName: { 'zh-TW': '要給 --name（專案或店名）', en: 'Pass --name (project or business name)' },
  langBad: { 'zh-TW': '--lang 只能 zh-TW 或 en', en: '--lang must be zh-TW or en' },
  doneNew: { 'zh-TW': '開好新專案', en: 'New project created' },
  doneJoin: { 'zh-TW': '加進已有的專案', en: 'Added to the existing project' },
  doneHead: {
    'zh-TW': (v: { what: string; dir: string; key: string; pack: string; n: number; dry: boolean }) => `${v.what}：${v.dir}（代號 ${v.key}，${v.pack}，${v.n} 位員工）${v.dry ? '【乾跑，什麼都沒建】' : ''}`,
    en: (v: { what: string; dir: string; key: string; pack: string; n: number; dry: boolean }) => `${v.what}: ${v.dir} (key ${v.key}, ${v.pack}, ${v.n} agents)${v.dry ? ' [dry run, nothing was created]' : ''}`,
  },
  doneFiles: {
    'zh-TW': (v: { n: number; skipped: number; envFile: string }) => `新增 ${v.n} 個檔${v.skipped ? `；已經有的 ${v.skipped} 個沒動` : ''}；設定檔（金鑰）在 ${v.envFile}，不進 repo`,
    en: (v: { n: number; skipped: number; envFile: string }) => `Added ${v.n} files${v.skipped ? `; left ${v.skipped} existing ones untouched` : ''}; the settings file (keys) is ${v.envFile}, not in the repo`,
  },
  doneAi: { 'zh-TW': (v: { s: string }) => `AI：${v.s}`, en: (v: { s: string }) => `AI: ${v.s}` },
  next: { 'zh-TW': '接下來：', en: 'Next steps:' },
  pkgAdded: { 'zh-TW': 'package.json（加了模組）', en: 'package.json (kit added)' },
})

// ─────────── schedule ───────────
export const SCHEDULE = defineMessages({
  keyBad: { 'zh-TW': (v: { key: string }) => `專案代號不合法：${v.key}`, en: (v: { key: string }) => `Invalid project key: ${v.key}` },
  fieldBad: { 'zh-TW': (v: { k: string }) => `${v.k} 不合法`, en: (v: { k: string }) => `${v.k} is invalid` },
  unit: { 'zh-TW': (v: { key: string; job: string }) => `AI 團隊 ${v.key}：${v.job}`, en: (v: { key: string; job: string }) => `AI team ${v.key}: ${v.job}` },
  timer: { 'zh-TW': (v: { key: string; job: string }) => `AI 團隊 ${v.key}：${v.job} 排程`, en: (v: { key: string; job: string }) => `AI team ${v.key}: ${v.job} schedule` },
  crontab: {
    'zh-TW': (v: { key: string }) => `# AI 團隊 ${v.key} 的排程（aiteam:${v.key} 標記的這幾行由模組產生）`,
    en: (v: { key: string }) => `# Schedule for AI team ${v.key} (lines tagged aiteam:${v.key} are generated by the kit)`,
  },
  linger: { 'zh-TW': '沒登入也要跑（雲端主機、伺服器）：loginctl enable-linger $USER', en: 'To run without being logged in (cloud VM, server): loginctl enable-linger $USER' },
  winNoSandbox: {
    'zh-TW': '本機開發工人（dev）在原生 Windows 沒有 Claude Code 沙箱，不會跑；建議在 WSL2 裡用 linux 或 cron 排程，或在設定檔寫 KIT_DEV_SANDBOX=off 明講自己承擔風險',
    en: 'The local dev worker (dev) has no Claude Code sandbox on native Windows, so it will not run; use the linux or cron schedule inside WSL2, or set KIT_DEV_SANDBOX=off in the settings file to accept the risk explicitly',
  },
  winCmd: {
    'zh-TW': '在放這些 .cmd 的資料夾用「命令提示字元」執行安裝指令（%CD% 是目前資料夾）',
    en: 'Run the install commands in Command Prompt from the folder that holds these .cmd files (%CD% is the current folder)',
  },
  installHead: { 'zh-TW': '安裝（要老闆說才裝；在這個資料夾裡執行）：', en: 'Install (only when the owner says so; run inside this folder):' },
  uninstallHead: { 'zh-TW': '移除：', en: 'Remove:' },
  notesHead: { 'zh-TW': '注意：', en: 'Notes:' },
})

// ─────────── team（匯出匯入） ───────────
export const TEAM = defineMessages({
  pii: { 'zh-TW': '匯出內容看起來有個資，不給', en: 'The export looks like it contains personal data, refusing' },
  version: { 'zh-TW': (v: { v: number }) => `匯出檔版本 ${v.v} 不認得`, en: (v: { v: number }) => `Unknown export file version ${v.v}` },
  importedFrom: { 'zh-TW': (v: { from: string }) => `匯入自 ${v.from}`, en: (v: { from: string }) => `imported from ${v.from}` },
})

// ─────────── upgrade ───────────
export const UPGRADE = defineMessages({
  noMarkers: { 'zh-TW': '找不到模組管的那一段（begin／end 記號被刪了）', en: 'The kit-managed section is missing (the begin/end markers were removed)' },
  blockChanged: { 'zh-TW': '模組管的那一段被專案改過', en: 'The project changed the kit-managed section' },
  noBlock: { 'zh-TW': '新版沒有模組區塊', en: 'The new version has no kit section' },
  fileChanged: { 'zh-TW': '專案改過模組管的檔', en: 'The project changed a kit-managed file' },
})

// ─────────── 主選單（main.ts） ───────────
export const MAIN = defineMessages({
  noDefault: { 'zh-TW': 'aiteam.config.ts 沒有 export default defineProject(...)', en: 'aiteam.config.ts has no export default defineProject(...)' },
  stopFirst: { 'zh-TW': '團隊正在上班（內建資料庫被它開著）：先 npx ai-team-kit stop，做完再 start --background', en: 'The team is running (it holds the built-in database): run npx ai-team-kit stop first, then start --background again' },
  migrateLocal: { 'zh-TW': '用的是內建資料庫：每次上班（start）會自己建好、升級資料表，不用手動跑 migrate', en: 'Using the built-in database: tables are created and upgraded automatically every time the team starts; no need to run migrate' },
  needDb: { 'zh-TW': '要設 AITEAM_DATABASE_URL（放專案的密鑰檔，不進 repo）', en: 'Set AITEAM_DATABASE_URL (in the project\'s key file, not in the repo)' },
  usageRelease: { 'zh-TW': '用法：ai-team-kit worker release [auto|release|makeup|hotfix|prd] [--dry]', en: 'Usage: ai-team-kit worker release [auto|release|makeup|hotfix|prd] [--dry]' },
  usageWorker: { 'zh-TW': '用法：ai-team-kit worker dev｜release｜backup', en: 'Usage: ai-team-kit worker dev|release|backup' },
  usageAi: { 'zh-TW': '用法：ai-team-kit ai detect [--json] [--offline]', en: 'Usage: ai-team-kit ai detect [--json] [--offline]' },
  platformBad: { 'zh-TW': (v: L) => `--platform 只能 ${v.list}／auto`, en: (v: L) => `--platform must be ${v.list} or auto` },
  needKey: { 'zh-TW': '要給 --key（專案代號）', en: 'Pass --key (project key)' },
  scheduleDone: {
    'zh-TW': (v: { dir: string; platform: string }) => `排程設定檔產在 ${v.dir}（${v.platform}，沒有載入）。安裝方法見 INSTALL.txt：`,
    en: (v: { dir: string; platform: string }) => `Schedule files written to ${v.dir} (${v.platform}, not loaded). See INSTALL.txt for how to install:`,
  },
  note: { 'zh-TW': (v: { s: string }) => `注意：${v.s}`, en: (v: { s: string }) => `Note: ${v.s}` },
  verified: { 'zh-TW': (v: { n: number; t: number }) => `驗證完成（已 ROLLBACK）：${v.n} 支、${v.t} 張表`, en: (v: { n: number; t: number }) => `Verified (rolled back): ${v.n} migrations, ${v.t} tables` },
  notRun: { 'zh-TW': (v: L) => `還沒跑：${v.list}`, en: (v: L) => `Not run yet: ${v.list}` },
  allRun: { 'zh-TW': '全部都跑過了', en: 'All migrations have been applied' },
  applied: {
    'zh-TW': (v: { list: string; skipped: number }) => `跑了：${v.list || '（沒有新的）'}；已經跑過：${v.skipped} 支`,
    en: (v: { list: string; skipped: number }) => `Applied: ${v.list || '(nothing new)'}; already applied: ${v.skipped}`,
  },
  synced: {
    'zh-TW': (v: { n: number; list: string }) => `同步 ${v.n} 位員工；補了開關：${v.list || '（沒有）'}`,
    en: (v: { n: number; list: string }) => `Synced ${v.n} agents; flags added: ${v.list || '(none)'}`,
  },
  exported: {
    'zh-TW': (v: { file: string; roles: number; flags: number }) => `匯出到 ${v.file}（${v.roles} 位員工、${v.flags} 個開關）`,
    en: (v: { file: string; roles: number; flags: number }) => `Exported to ${v.file} (${v.roles} agents, ${v.flags} flags)`,
  },
  needImportFile: { 'zh-TW': '要給匯入檔：import-team <檔案>', en: 'Pass the file to import: import-team <file>' },
  imported: {
    'zh-TW': (v: { flags: number; overrides: number; kpi: number; skipped: string }) => `匯入：開關 ${v.flags}、等級覆寫 ${v.overrides}、KPI 目標 ${v.kpi}${v.skipped ? `；略過 ${v.skipped}` : ''}`,
    en: (v: { flags: number; overrides: number; kpi: number; skipped: string }) => `Imported: ${v.flags} flags, ${v.overrides} level overrides, ${v.kpi} KPI targets${v.skipped ? `; skipped ${v.skipped}` : ''}`,
  },
  help: {
    'zh-TW': 'ai-team-kit <指令>\n  setup             一次做完：裝團隊、裝套件、背景上班（一句話安裝就是這個）\n  start [--background]  上班（--background 背景跑）；stop 下班\n  status            團隊在做什麼、幾件等你決定\n  approvals         等你決定的事；approve <編號>｜reject <編號> <原因>｜revise <編號> <要改哪裡>\n  ask "<要做的事>"   交辦給團隊；asks 看結果\n  telegram setup --token <token>  接 Telegram（選用）\n  ai detect         這台電腦能用什麼 AI（本機模型、API 金鑰、登入的 CLI）\n  init [資料夾]      裝好 AI 團隊（--name、--pack、--deciders、--notify、--ai、--yes、--json）\n  migrate [--dry]   套 migration\n  verify            交易內驗證 migration 後 ROLLBACK\n  doctor            健康檢查\n  export-team       匯出團隊設定\n  import-team <檔>  匯入團隊設定\n  agents-sync       職位說明書 → 資料庫\n  worker dev        工作主機上的本機開發跑一輪\n  worker release    網站自動上線跑一輪\n  worker backup     每天備份\n  schedule          產工作主機的背景排程（macOS／Linux／cron／Windows，只產檔）',
    en: 'ai-team-kit <command>   (--lang zh-TW|en)\n  setup             do it all: install the team, install packages, start working in the background\n  start [--background]  start working (--background keeps running); stop to stop\n  status            what the team is doing, how many items wait for you\n  approvals         items waiting for you; approve <code> | reject <code> <reason> | revise <code> <what to change>\n  ask "<task>"      hand work to the team; asks to see results\n  telegram setup --token <token>  connect Telegram (optional)\n  ai detect         which AI this computer can use (local models, API keys, logged-in CLIs)\n  init [folder]     set up the AI team (--name, --pack, --deciders, --notify, --ai, --lang, --yes, --json)\n  migrate [--dry]   apply migrations\n  verify            check migrations inside a transaction, then roll back\n  doctor            health check\n  export-team       export the team settings\n  import-team <f>   import team settings\n  agents-sync       job descriptions -> database\n  worker dev        one round of the local dev worker on the work machine\n  worker release    one round of automatic website release\n  worker backup     daily backup\n  schedule          write the work machine\'s background schedule (macOS / Linux / cron / Windows; files only)',
  },
})
