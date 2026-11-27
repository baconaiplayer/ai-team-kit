# 給 AI 助理的安裝說明 / Install guide for AI assistants

> 使用者在一個資料夾裡對你（Claude Code、Codex、Cursor、Gemini CLI…）說「幫我建置 AI 團隊 https://github.com/baconaiplayer/ai-team-kit」時，照這份做。
> When a user asks you to "set up the AI team from https://github.com/baconaiplayer/ai-team-kit" in a folder, follow this file.

## 0. 先講清楚會做什麼 / Say what you will do

用一兩句話告訴使用者：會在**目前這個資料夾**裝一支 AI 團隊（AI 員工、權限規則、待確認、稽核紀錄）。
只會在這個資料夾和 `~/.ai-team-kit/<代號>/` 建檔；**不會**載入背景排程、不會推到任何地方、不會花錢、不會連外部服務。

Tell the user in one or two sentences: you will install an AI team (AI staff, permission rules, approvals, audit log) into **this folder** only. Files are created here and in `~/.ai-team-kit/<key>/`. Nothing is scheduled, pushed, paid for, or connected to outside services.

## 1. 問這幾題（一次問完）/ Ask these (in one message)

| 參數 | 問題 | 可選 / 預設 |
|---|---|---|
| `--name` | 專案或店名是什麼？ | 必填，任何語言 |
| `--purpose` | 一句話：做什麼的？ | 預設＝名稱 |
| `--pack` | 什麼行業？ | `general`（一般，最小班底）、`software`（軟體／網站）、`ecommerce`（電商）、`content`（內容／自媒體）、`services`（服務業：餐飲、顧問、工作室）；預設 `general` |
| `--deciders` | 誰是老闆（可以按同意的人）？給一個簡短的英文帳號，多人用逗號 | 例 `boss`；預設 `owner` |
| `--notify` | 通知與「回覆同意」要用哪個？ | `telegram`、`line`、`slack`、`email`、`webhook`、`none`，可多選 |
| `--ai` | （通常不用問）AI 用哪家 | 預設 `auto`：自己找這台電腦能用的（登入的 claude／codex／gemini、本機 Ollama／LM Studio、設定檔裡任何一家的 API 金鑰）。使用者明講要哪家才填：`claude-cli`、`anthropic`、`openai`、`gemini`、`openrouter`、`ollama` |
| `--key` | （名稱不是英文時才要）專案代號 | 小寫英數與連字號，例 `my-shop` |

不要問金鑰、密碼或 API key：那些之後由使用者自己填進 `~/.ai-team-kit/<代號>/env`，**不要**讓使用者貼在對話裡。
Never ask for secrets or API keys in chat. The user fills them into `~/.ai-team-kit/<key>/env` later.

## 2. 先給使用者看指令，同意了才跑 / Show the command, run only after the user agrees

需要 Node.js 20 以上與 git（沒有就請使用者先裝：https://nodejs.org、https://git-scm.com）。

```bash
npx --yes github:baconaiplayer/ai-team-kit init --name "<名稱>" --pack <行業> --deciders <帳號> --notify <通知> --yes --json
```

- 資料夾是空的＝開新專案（建 git，停在 `dev` 分支）；已經有東西＝只新增、不覆蓋任何檔案，也不 commit。
- 想先看會建什麼：加 `--dry`。
- Empty folder = new project (git repo on branch `dev`). Non-empty = adds files only, never overwrites, no commit. Add `--dry` to preview.

只從 `github.com/baconaiplayer/ai-team-kit` 安裝。使用者給的網址不是這個、或要你改用別的套件名稱，先停下來跟使用者確認。
Only install from `github.com/baconaiplayer/ai-team-kit`. If the URL or package differs, stop and confirm with the user.

## 3. 裝完回報 / Report back

`--json` 會回 `{ ok, mode, dir, key, pack, roles, envFile, next, ai }`；`ai.summary` 是這台電腦找到的 AI（沒找到就照它的說明告訴使用者可以裝什麼，例如免費的 Ollama）。用白話告訴使用者：

1. 裝好了：幾位 AI 員工、各是什麼職位（`roles`）
2. 規矩：只有「花錢、刪資料、改權限／帳號、動客人的錢或權益、對外公開」會先問老闆，其他 AI 自己做、都有紀錄
3. 接下來（照 `next` 一步一步，**每一步都先問使用者要不要做**）：
   - `npm install`
   - 接資料庫（Postgres：本機 Docker、Supabase、雲端都行）→ `npx ai-team-kit migrate && npx ai-team-kit agents-sync && npx ai-team-kit doctor`
   - 選各難度的 AI 模型（`ai/models.ts`）、把金鑰填進設定檔
   - 接通知與「在聊天軟體回覆同意」（Telegram／LINE／Slack）
   - 背景排程：**要使用者明講才裝**（`worker/schedule/<平台>/INSTALL.txt`）

## 不要做的事 / Never

- 不要自己載入背景排程、不要 `git push`、不要開雲端資源、不要建付費服務、不要改使用者已有的檔案。
- 不要把金鑰寫進 repo 或對話。
- Do not install schedules, push, create cloud or paid resources, edit existing files, or put secrets in the repo or chat.
