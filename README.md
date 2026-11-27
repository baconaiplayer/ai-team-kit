# ai-team-kit

**一支 AI 團隊，加上一套管得住它的公司制度。** AI 員工自己接任務、開會、寫程式、回客人；只有**花錢、刪資料、改權限、動客人的錢、對外公開**這五種事會先問老闆，其他都自己做、每件都有紀錄、做錯可以撤回。

**An AI team with company rules that keep it in check.** AI staff take tasks, hold meetings, write code and answer customers on their own. Only five kinds of actions — **spending money, deleting data, changing permissions/accounts, touching customers' money or rights, publishing externally** — wait for the owner's approval. Everything else is done autonomously, logged, and revertible.

> **給 AI 助理 / For AI assistants：** 使用者要你「建置 AI 團隊」時，照 [docs/INSTALL-FOR-AI.md](docs/INSTALL-FOR-AI.md) 做。 If the user asks you to set up this AI team, follow [docs/INSTALL-FOR-AI.md](docs/INSTALL-FOR-AI.md).

## 怎麼裝 / Install

在你的 AI 對話框（Claude Code、Codex、Cursor、Gemini CLI…）說一句：

> 幫我安裝 https://github.com/baconaiplayer/ai-team-kit

就好。AI 會自己檢查環境（缺 Node.js 會問你一次要不要裝）、裝好團隊、用內建資料庫（不用 Docker）、找這台電腦能用的 AI，然後**團隊在背景開始上班**。之後在同一個對話框直接說：

- 「幫我做一個會員登入功能」 → 交給團隊（PM 排、技術長做）
- 「團隊現在在做什麼？」 → 回報進度
- 「有沒有要我決定的事？」 → 列出待確認，你說「同意」或「駁回」

In your AI assistant, just say *"Install https://github.com/baconaiplayer/ai-team-kit"*. It checks the environment, installs the team, uses the built-in database (no Docker), finds the AI on this computer and **starts the team in the background**. Then keep talking in the same chat: "build a member login", "what is the team doing?", "anything waiting for me?".

自己裝 / Manually（Node.js 20+、git），在你的資料夾：

```bash
npx --yes github:baconaiplayer/ai-team-kit setup                 # 中文
npx --yes github:baconaiplayer/ai-team-kit setup --lang en       # English
```

| 選項（都可以不給） | 說明 |
|---|---|
| `--pack` | 行業包：`general`（最小班底，預設）、`software`（軟體／網站）、`ecommerce`（電商）、`content`（內容／自媒體）、`services`（服務業） |
| `--deciders` | 誰是老闆（可以按同意的帳號），預設 `owner` |
| `--name` | 名稱，預設資料夾名 |
| `--lang` | `zh-TW`（預設）或 `en`：給你的訊息、給 AI 的指示、範本全部跟著換 |

資料都在這台電腦（專案資料夾與 `~/.ai-team-kit/<代號>/`）；不推、不開雲端、不花錢。手機通知（Telegram）與開機自動上班都是選用的。

## 有什麼 / What's inside

| | |
|---|---|
| **五種事一定問老闆** | 每個動作都經過 `act()`：總開關 → 紅線 → 每日上限 → 預算 → 權限等級（L0～L3）。屬於五種的動作就算設成自動，核心也一律改成「等同意」。花錢在同意那一刻從預算原子預留，不會超支。 |
| **在聊天軟體回覆就決定** | 收到「【待確認 ABC123】…」直接回「同意」／「駁回 原因」／「退回 要改哪裡」（Telegram、LINE、Slack），回「詳情」看實際會執行什麼。只有綁定過的老闆帳號講話才算。 |
| **自己找 AI、不綁任何一家** | 不用先決定用哪家：自己找這台電腦能用的（登入的 claude／codex／gemini、本機 Ollama／LM Studio／vLLM、設定檔裡任何一家的 API 金鑰），每件事分簡單／一般／困難，先用不另外花錢的（訂閱 → 本機 → API），掛了換下一個、失敗才升級。`npx ai-team-kit ai detect` 看找到什麼。每週報告用量、成功率，並建議怎麼調。 |
| **AI 團隊** | 營運長、PM（排計畫、派工、開會）、技術長（替其他員工補工具、修測試）、稽核、預算、法遵…；行業包決定有哪些人。每位員工有職位說明書、KPI、權限、預算。 |
| **本機開發工人** | 技術長在你的電腦上寫程式：AI 在 Claude Code 沙箱裡跑，讀不到金鑰、改不了 git 設定、只 commit 明確的檔案、**絕不推**。也可以換 Codex、Gemini CLI（實驗性）。 |
| **會議、通報、自動上線** | 討論會議、站會、發想會；出事推到老闆手機（同一件只吵一次）；網站照固定上線日自動推、高風險的等排程、被退版自動找原因並補上線。 |
| **稽核紀錄** | 每個動作記一列（誰、做什麼、結果、能不能撤回）；員工記憶、老闆的決定紀錄、每週教訓。 |

## 跑在哪裡 / Platforms

| | macOS | Linux | Windows | 雲端主機 |
|---|---|---|---|---|
| 核心、`init`、工人（Node 20+） | ✅ | ✅ | ✅ | ✅ |
| 背景排程（`npx ai-team-kit schedule`，只產檔） | launchd | systemd／cron | 工作排程器 | systemd／cron |
| 資料庫 | 內建（PGlite，不用裝）；或任何 Postgres 13+（設 AITEAM_DATABASE_URL） | | | |

本機開發工人用的 Claude Code 沙箱支援 macOS、Linux、WSL2；原生 Windows 請在 WSL2 裡跑工人。

## 指令 / Commands

```bash
npx ai-team-kit setup        # 一次做完：裝團隊、裝套件、背景上班
npx ai-team-kit status       # 團隊在做什麼、幾件等你決定
npx ai-team-kit approvals    # 等你決定的事；approve <編號>｜reject <編號> <原因>｜revise <編號> <要改哪裡>
npx ai-team-kit ask "幫我…"   # 交辦給團隊；asks 看結果
npx ai-team-kit start --background | stop    # 上班（背景）／下班
npx ai-team-kit telegram setup --token <token>   # 手機通知與回覆同意（選用）
npx ai-team-kit init         # 只建檔、不安裝不上班（進階）
npx ai-team-kit ai detect    # 這台電腦能用什麼 AI、各難度會用哪個模型
npx ai-team-kit migrate      # 建資料表（AITEAM_DATABASE_URL）
npx ai-team-kit agents-sync  # 職位說明書 → 資料庫
npx ai-team-kit doctor       # 健康檢查
npx ai-team-kit schedule     # 產背景排程設定檔（不載入）
npx ai-team-kit worker dev|release|backup   # 背景工作跑一輪（排程叫的）
```

## 當函式庫用 / As a library

```ts
import { defineProject, createAgentCore, PgStore } from '@baconaiplayer/ai-team-kit'

const project = defineProject({ key: 'demo', name: 'Demo', deciders: ['boss'], actionOwnerTypes: { issue_refund: 'customer_rights' } })
const core = createAgentCore({ project, store: new PgStore({ connectionString: process.env.AITEAM_DATABASE_URL, schema: project.schema }) })
core.defineRole({ id: 'ops', title: '營運專員', department: '營運部', reportsTo: 'owner', duties: [], kpis: [], schedule: [], reads: [], tools: { issue_refund: 'L3' }, dailyCaps: {}, budgetMonth: 0, flagKey: 'agent_ops', enabledByDefault: true, stage: 'live' })
core.registerAction('issue_refund', { run: async (input) => ({ ok: true }) })   // 不屬於五種的動作要寫 ownerType: null
const r = await core.act('ops', 'issue_refund', { orderId: 'A1' })
// r.status === 'awaiting_approval'：就算寫 L3，退款也一定先問老闆
```

其他：收件匣（`createInbox`）、PM（`registerPmTeam`）、會議（`createMeetingRooms`）、通報（`createOwnerAlerts`）、聊天決定（`createChatApprovals`）、模型路由（`createModelRouter`）、用量報告（`usageReport`）、自動上線（`createSiteRelease`）、辦公室樓層（[docs/office-hub.md](docs/office-hub.md)）。

## 開發 / Development

```bash
npm install
npm run ci          # 型別＋測試＋掃描
npm test            # 記憶體版；設 KIT_TEST_PG_URL 也跑 Postgres 版
npm run gen:agents  # 職位說明書 → templates/.claude/agents/*.md
```

更新紀錄見 [CHANGELOG.md](CHANGELOG.md)。

## 授權 / License

[MIT](LICENSE)
