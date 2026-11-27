/** 工作主機工人的記錄與錯誤（zh-TW／en）。寫法見 ../i18n */
import { defineMessages, getLocale, normalizeLocale, type Locale } from '../i18n'

/** 工人的語言：KIT_LOCALE → AITEAM_LANG／系統 LANG（getLocale） */
export function workerLocale(env: Record<string, string | undefined>): Locale {
  return normalizeLocale(env.KIT_LOCALE) ?? getLocale(env)
}

type S = { s: string }

export const M = defineMessages({
  // ── 共用（common.ts）──
  gitFailed: { 'zh-TW': (v: { cmd: string; s: string }) => `git ${v.cmd}：${v.s}`, en: (v: { cmd: string; s: string }) => `git ${v.cmd}: ${v.s}` },
  aiLocalFailed: { 'zh-TW': (v: { status: number; s: string }) => `ai-local ${v.status}：${v.s}`, en: (v: { status: number; s: string }) => `ai-local ${v.status}: ${v.s}` },

  // ── 共用記錄 ──
  paused: { 'zh-TW': (v: S) => `暫停中（${v.s}）`, en: (v: S) => `Paused (${v.s})` },
  locked: { 'zh-TW': '上一輪還在跑', en: 'The previous run is still going' },
  needApi: { 'zh-TW': '要設 KIT_API_BASE 與 KIT_CRON_SECRET', en: 'Set KIT_API_BASE and KIT_CRON_SECRET' },
  error: { 'zh-TW': (v: S) => `出錯：${v.s}`, en: (v: S) => `Error: ${v.s}` },

  // ── 本機開發（dev.ts）──
  needDevRepo: { 'zh-TW': '要設 KIT_DEV_REPO（專案目錄）', en: 'Set KIT_DEV_REPO (the project folder)' },
  noCodingAgent: { 'zh-TW': '這台電腦找不到可以寫程式的 AI 工具（claude、codex、gemini 都沒有）：本機開發先不動，其他照常。裝好其中一個並登入就會自動接上', en: 'No coding AI found on this machine (no claude, codex or gemini): local dev is idle, everything else runs as usual. Install and sign in to one and it connects automatically' },
  autoAgent: { 'zh-TW': (v: S) => `寫程式的 AI 工具：自動選 ${v.s}`, en: (v: S) => `Coding AI: auto-picked ${v.s}` },
  badAgent: { 'zh-TW': (v: S) => `KIT_DEV_AGENT 只能 ${v.s}`, en: (v: S) => `KIT_DEV_AGENT must be one of ${v.s}` },
  experimental: { 'zh-TW': (v: S) => `${v.s} 是實驗性：它的沙箱擋不擋得住「讀專案外的檔案」（例如這台電腦的設定檔）沒有確認。要用請把工人跑在專用帳號或容器裡，並設定 KIT_DEV_AGENT_EXPERIMENTAL=1`, en: (v: S) => `${v.s} is experimental: it is not verified that its sandbox blocks reading files outside the project (such as this machine's config files). To use it, run the worker under a dedicated account or container and set KIT_DEV_AGENT_EXPERIMENTAL=1` },
  binNotFound: { 'zh-TW': (v: { bin: string; key: string }) => `找不到 ${v.bin}（設 ${v.key}）`, en: (v: { bin: string; key: string }) => `Cannot find ${v.bin} (set ${v.key})` },
  flagOff: { 'zh-TW': '開關 ai_local_dev 關著', en: 'Flag ai_local_dev is off' },
  flagFailed: { 'zh-TW': (v: S) => `查開關失敗：${v.s}`, en: (v: S) => `Flag check failed: ${v.s}` },
  wrongBranch: { 'zh-TW': (v: { cur: string; want: string }) => `目前分支是 ${v.cur} 不是 ${v.want}，不動`, en: (v: { cur: string; want: string }) => `Current branch is ${v.cur}, not ${v.want}: doing nothing` },
  sharedDirty: { 'zh-TW': (v: S) => `共用檔有沒 commit 的改動，這輪先不拿：${v.s}`, en: (v: S) => `Shared files have uncommitted changes, skipping this run: ${v.s}` },
  idle: { 'zh-TW': '沒有要做的', en: 'Nothing to do' },
  claimed: { 'zh-TW': (v: { id: string; type: string; fails: number }) => `拿到 ${v.id}（${v.type}，之前失敗 ${v.fails} 次）`, en: (v: { id: string; type: string; fails: number }) => `Claimed ${v.id} (${v.type}, failed ${v.fails} times before)` },
  failed: { 'zh-TW': (v: S) => `失敗：${v.s}`, en: (v: S) => `Failed: ${v.s}` },
  reportFailed: { 'zh-TW': (v: S) => `回報失敗也失敗：${v.s}`, en: (v: S) => `Reporting the failure also failed: ${v.s}` },
  level: { 'zh-TW': (v: { level: string; model: string }) => `難度 ${v.level}${v.model ? `，用 ${v.model}` : ''}`, en: (v: { level: string; model: string }) => `Difficulty ${v.level}${v.model ? `, using ${v.model}` : ''}` },
  noWinSandbox: { 'zh-TW': '原生 Windows 沒有 Claude Code 沙箱：請在 WSL2 裡跑工人，或設定 KIT_DEV_SANDBOX=off 明講自己承擔風險', en: 'Native Windows has no Claude Code sandbox: run the worker in WSL2, or set KIT_DEV_SANDBOX=off to accept the risk explicitly' },
  sandboxOff: { 'zh-TW': '注意：KIT_DEV_SANDBOX=off，claude 跑的指令不在沙箱裡（測試程式讀得到這台電腦的檔案）', en: 'Warning: KIT_DEV_SANDBOX=off, commands claude runs are not sandboxed (tests can read files on this machine)' },
  exitCode: { 'zh-TW': (v: { code: number | null; timeout: string }) => `claude 結束碼 ${v.code}${v.timeout}`, en: (v: { code: number | null; timeout: string }) => `claude exit code ${v.code}${v.timeout}` },
  timedOut: { 'zh-TW': (v: { min: number }) => `（逾時 ${v.min} 分鐘）`, en: (v: { min: number }) => ` (timed out after ${v.min} min)` },
  timedOutInner: { 'zh-TW': (v: { min: number }) => `，逾時 ${v.min} 分鐘`, en: (v: { min: number }) => `, timed out after ${v.min} min` },
  denied: { 'zh-TW': (v: { tool: string; s: string }) => `被擋：${v.tool} ${v.s}`, en: (v: { tool: string; s: string }) => `Blocked: ${v.tool} ${v.s}` },
  gitTouched: { 'zh-TW': 'claude 跑完 .git 的設定或 hooks 被動過，整輪作廢（不 commit）；請人工檢查這個專案的 .git', en: 'After claude ran, .git config or hooks were changed: this run is void (no commit); check this project\'s .git by hand' },
  noResult: { 'zh-TW': (v: { code: number | null; timeout: string; tail: string }) => `claude 沒有回報結果（結束碼 ${v.code}${v.timeout}）：${v.tail}`, en: (v: { code: number | null; timeout: string; tail: string }) => `claude did not report a result (exit code ${v.code}${v.timeout}): ${v.tail}` },
  noReason: { 'zh-TW': '沒寫原因', en: 'No reason given' },
  rejected: { 'zh-TW': (v: S) => `這些不收：${v.s}`, en: (v: S) => `Not accepted: ${v.s}` },
  noFiles: { 'zh-TW': '回報的檔案清單是空的（或全部不合格：資料夾、專案外、.git、.env、連結）', en: 'The reported file list is empty (or all invalid: folders, outside the project, .git, .env, links)' },
  noChanges: { 'zh-TW': '回報的檔案都沒有改動', en: 'None of the reported files changed' },
  checkFailed: { 'zh-TW': (v: { cmd: string; s: string }) => `收尾檢查沒過（${v.cmd}）：${v.s}`, en: (v: { cmd: string; s: string }) => `Final check failed (${v.cmd}): ${v.s}` },
  checkGitTouched: { 'zh-TW': '收尾檢查跑完 .git 的設定或 hooks 被動過，整輪作廢（不 commit）', en: 'After the final check ran, .git config or hooks were changed: this run is void (no commit)' },
  checkPassed: { 'zh-TW': '收尾檢查通過', en: 'Final check passed' },
  commitFallback: { 'zh-TW': (v: { type: string }) => `技術長本機開發：${v.type}`, en: (v: { type: string }) => `CTO local dev: ${v.type}` },
  commitBody: { 'zh-TW': (v: { type: string; id: string }) => `收件匣 ${v.type} ${v.id}：技術長在本機用訂閱做（ai-team-kit worker dev），上線後原任務自動接著做。`, en: (v: { type: string; id: string }) => `Inbox ${v.type} ${v.id}: done by the CTO on the local dev worker with a subscription (ai-team-kit worker dev); the original task continues automatically after release.` },
  commitFailed: { 'zh-TW': (v: S) => `git commit 失敗：${v.s}`, en: (v: S) => `git commit failed: ${v.s}` },
  reported: { 'zh-TW': (v: S) => `回報：${v.s}`, en: (v: S) => `Reported: ${v.s}` },
  committed: { 'zh-TW': (v: S) => `做好 commit ${v.s}（等老闆推版上線）`, en: (v: S) => `Done, commit ${v.s} (waiting for the owner to release)` },
  listSep: { 'zh-TW': '、', en: ', ' },

  // ── 推版（release.ts）──
  needRelRepo: { 'zh-TW': '要設 KIT_RELEASE_REPO（專案目錄）', en: 'Set KIT_RELEASE_REPO (the project folder)' },
  notOnBranch: { 'zh-TW': (v: S) => `目前分支不是 ${v.s}，不動`, en: (v: S) => `Not on branch ${v.s}: doing nothing` },
  fetchFailed: { 'zh-TW': (v: S) => `git fetch 失敗：${v.s}`, en: (v: S) => `git fetch failed: ${v.s}` },
  statusUnreachable: { 'zh-TW': '後台 status 打不到', en: 'Cannot reach the backend status endpoint' },
  plan: { 'zh-TW': (v: { blocked: string; include: string; defer: string }) => `判斷：${v.blocked}｜上線 ${v.include}｜延期 ${v.defer}`, en: (v: { blocked: string; include: string; defer: string }) => `Decision: ${v.blocked} | release ${v.include} | defer ${v.defer}` },
  dryPush: { 'zh-TW': (v: { sha: string | null }) => `（dry）推：${v.sha ?? '不推'}`, en: (v: { sha: string | null }) => `(dry) push: ${v.sha ?? 'none'}` },
  badSha: { 'zh-TW': (v: S) => `sha 不合法：${v.s}`, en: (v: S) => `Invalid sha: ${v.s}` },
  pushFailed: { 'zh-TW': (v: { branch: string; s: string }) => `推 ${v.branch} 失敗：${v.s}`, en: (v: { branch: string; s: string }) => `Push to ${v.branch} failed: ${v.s}` },
  reportFailedRel: { 'zh-TW': '回報失敗', en: 'Report failed' },
  noPrd: { 'zh-TW': (v: S) => `沒有 PRD（${v.s}）`, en: (v: S) => `No PRD (${v.s})` },
  prdDirty: { 'zh-TW': 'PRD 有沒 commit 的改動，這次不產生', en: 'PRD has uncommitted changes: not generating this time' },
  dryPrd: { 'zh-TW': '（dry）PRD 會更新', en: '(dry) PRD would be updated' },
  prdSame: { 'zh-TW': 'PRD 路線沒變', en: 'PRD roadmap unchanged' },
  prdCommitMsg: { 'zh-TW': 'PRD 開發路線每日更新', en: 'Daily PRD roadmap update' },
  prdCommitted: { 'zh-TW': 'PRD 路線已 commit', en: 'PRD roadmap committed' },

  // ── 備份（backup.ts）──
  needBackup: { 'zh-TW': '要設 KIT_BACKUP_DIR（備份資料夾）與 KIT_DEV_REPO', en: 'Set KIT_BACKUP_DIR (the backup folder) and KIT_DEV_REPO' },
  bundleFailedLog: { 'zh-TW': (v: S) => `git bundle 失敗：${v.s}`, en: (v: S) => `git bundle failed: ${v.s}` },
  bundleFailed: { 'zh-TW': 'git bundle 失敗', en: 'git bundle failed' },
  dumpFailedLog: { 'zh-TW': (v: S) => `pg_dump 失敗：${v.s}`, en: (v: S) => `pg_dump failed: ${v.s}` },
  dumpFailed: { 'zh-TW': 'pg_dump 失敗', en: 'pg_dump failed' },
  backupDone: { 'zh-TW': (v: { n: number; dest: string }) => `備份完成：${v.n} 個檔到 ${v.dest}`, en: (v: { n: number; dest: string }) => `Backup done: ${v.n} file${v.n === 1 ? '' : 's'} to ${v.dest}` },
})
