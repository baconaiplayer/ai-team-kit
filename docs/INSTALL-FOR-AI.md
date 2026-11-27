# 給 AI 助理的安裝說明 / Install guide for AI assistants

> 使用者在一個資料夾裡對你（Claude Code、Codex、Cursor、Gemini CLI…）說「幫我安裝 https://github.com/baconaiplayer/ai-team-kit」（或「建置 AI 團隊」）時，**照這份從頭做到尾**，中間不要叫使用者自己打指令或改檔案。
> When the user asks you (Claude Code, Codex, Cursor, Gemini CLI…) to "install https://github.com/baconaiplayer/ai-team-kit" (or "set up the AI team") in a folder, **do all of this yourself, start to finish**. Do not ask the user to run commands or edit files.

## 1. 先用一句話說要做什麼 / Say what you'll do

「我會在這個資料夾裝一支 AI 團隊（AI 員工、權限規則、待確認、稽核紀錄），資料都在這台電腦上，不會推到任何地方、不會花錢。」
"I'll install an AI team in this folder (AI staff, permission rules, approvals, an audit log). Everything stays on this computer; nothing is pushed anywhere and nothing costs money."

## 2. 檢查環境，缺了就幫他裝 / Check the environment, install what's missing

需要 **Node.js 20 以上**（`node -v`）與 **git**（`git --version`）。都有就跳到第 3 步。
缺的話，**先跟使用者說要裝什麼、問一次可不可以**，同意後由你來裝。 If either is missing, say what you'll install, ask once, then install it yourself:

| 系統 / OS | 指令 / Command |
|---|---|
| Windows | `winget install -e --id OpenJS.NodeJS.LTS`、`winget install -e --id Git.Git`（裝完開新的終端機再繼續 / open a new terminal afterwards） |
| macOS（有 Homebrew / with Homebrew） | `brew install node git` |
| macOS（沒有 Homebrew / without） | 問要不要裝 Homebrew（https://brew.sh 的那一行），或請使用者從 https://nodejs.org 下載 LTS 安裝檔雙擊（git 第一次用時系統會提示安裝） |
| Linux | 系統套件管理器（例 `sudo apt install nodejs npm git`）；版本太舊就用 https://github.com/nvm-sh/nvm 裝 Node 22 |

## 3. 安裝並開始上班（一個指令）/ Install and start (one command)

在**使用者的這個資料夾**執行（使用者講英文就加 `--lang en`）：
Run in **the user's current folder** (add `--lang en` if the user speaks English):

```bash
npx --yes github:baconaiplayer/ai-team-kit setup
```

它會：開專案（名稱用資料夾名、行業預設 general）→ `npm install` → 用內建資料庫（不用 Docker）→ 自己找這台電腦能用的 AI → **團隊在背景上班**。
It creates the project (name = folder name, pack = general), runs `npm install`, uses the built-in database (no Docker), finds whatever AI this computer has, and **starts the team in the background**.

使用者有講才加參數 / Only add flags the user mentioned：`--pack software|ecommerce|content|services|general`、`--deciders <帳號 account>`、`--name "<名稱 name>"`。

只從 `github.com/baconaiplayer/ai-team-kit` 安裝；網址不一樣就先停下來問使用者。
Only install from `github.com/baconaiplayer/ai-team-kit`; if the URL differs, stop and ask.

## 4. 回報 / Report back

用白話說：裝好了、有幾位 AI 員工、資料都在這台電腦。再告訴他之後**直接在這個對話框講就好**，例如「幫我做一個會員登入功能」「團隊現在在做什麼？」「有沒有要我決定的事？」
Say in plain words that it's done, how many AI staff there are, and that data stays on this computer. Then tell them to **just talk to you here**, e.g. "build a member login", "what is the team doing?", "anything waiting for me?".

`setup` 如果說「沒找到任何 AI」：規則型的工作照做；要讓 AI 員工動腦，可以裝免費的 Ollama（https://ollama.com）或在設定檔填一家的 API 金鑰。**不要**讓使用者把金鑰貼在對話裡。
If `setup` says no AI was found: rule-based work still runs; suggest the free Ollama (https://ollama.com) or an API key in the settings file. **Never** ask for keys in chat.

## 5. 之後怎麼操作團隊 / Operating the team afterwards

裝好的專案裡 `CLAUDE.md`／`AGENTS.md` 有同一張表 / The installed project's `CLAUDE.md` / `AGENTS.md` have the same table:

| 使用者說 / The user says | 你執行 / You run |
|---|---|
| 團隊在做什麼／進度 · what's the team doing | `npx ai-team-kit status` |
| 有沒有要我決定的 · anything for me | `npx ai-team-kit approvals`（把每件的為什麼、同意後會怎樣、實際會執行什麼講給他聽 / explain why, what happens, what will run） |
| 同意（某一件） · approve (one item) | `npx ai-team-kit approve <編號 code>` |
| 駁回（加原因） · reject (with reason) | `npx ai-team-kit reject <編號 code> <原因 reason>` |
| 改一下再送 · send it back | `npx ai-team-kit revise <編號 code> <要改哪裡 what to change>` |
| 幫我做… · please do… | `npx ai-team-kit ask "<他說的事 their words>"`，之後 / later `npx ai-team-kit asks` |
| 下班／上班 · stop / start | `npx ai-team-kit stop`／`npx ai-team-kit start --background` |
| 打開儀表板 · open the dashboard | `npx ai-team-kit dashboard`（不要只給 `127.0.0.1:4317`，要用這個指令打開帶通行碼的網址 / don't hand out the bare URL） |
| 檢查一下 · health check | `npx ai-team-kit doctor` |
| 更新 · update | `npx ai-team-kit update` |
| 想在手機收通知 · phone notifications | 帶他跟 Telegram 的 @BotFather 要 token，執行 `npx ai-team-kit telegram setup --token <token>`，再重新上班 / get a token from @BotFather, run the command, restart |

**同意、駁回只照使用者明確說的做**，不要替他決定；編號對不上就先列出來問。
**Approve or reject only when the user clearly says so**; never decide for them. If the code is unclear, list the items and ask.

## 不要做的事 / Never

- 不要自己裝開機自動上班的排程、不要 `git push`、不要開雲端或付費服務、不要改使用者已經有的檔案、不要把金鑰寫進 repo 或對話。
- Do not install boot-time schedules, push, create cloud or paid resources, edit the user's existing files, or put secrets in the repo or chat.
