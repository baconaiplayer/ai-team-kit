# 更新紀錄

格式：每一版一段，第一行是「這版學會了什麼」（一句話，會放進週報）。版本照 semver：修正＝patch、加功能＝minor、專案要配合改的＝major（附升級說明）。

## 0.7.3（2026-11-27）

這版學會了：使用者要的是答案本身，不是「已經回覆了」的摘要。

- 改：`asks` 與 Telegram 的完成通知印出團隊實際回覆的內容（這張與子任務底下的留言），沒有回覆才印收尾摘要。實測：交辦「想三個專案名字」→ 營運長派給特助 → 用 Claude 訂閱想好 → 現在看得到三個名字本身。

## 0.7.2（2026-11-27）

這版學會了：npm 會用 package-lock.json 把 git 依賴鎖在舊 commit，升級一定要指名版本安裝。

- 修：`update` 只改 package.json 的話會被 package-lock.json 鎖在舊版：改成 `npm install <套件>@github:…#<版本>`。
- 修：`start` 跑的收件匣與 PM 每日沒寫進排程紀錄表，健康檢查一直說「從來沒有跑過」。

## 0.7.1（2026-11-27）

這版學會了：使用者「用 Claude 安裝」，Claude 的程式往往不在 PATH 上（桌面版、編輯器擴充套件各放各的），要自己去找。

- 修：用 Claude 桌面版或 VS Code／Cursor 的 Claude Code 安裝時「找不到 AI」：`claude` 不在 PATH 也會找（正在 Claude Code 裡跑的那支、原生安裝器、桌面版 `~/Library/Application Support/Claude/claude-code/…`、編輯器擴充套件；同一處挑最新版），實測桌面版那支在背景用訂閱回答正常。
- 修：用內建資料庫時 `doctor` 要你設 AITEAM_DATABASE_URL：團隊上班中改問它（只看它自己會跑的排程、列出偵測到的 AI），沒上班就開內建資料庫；`migrate` 說明會自己建表。上班時每輪記心跳、PM 每日記排程。
- 加：`npx ai-team-kit dashboard`（用瀏覽器打開帶通行碼的完整網址）；通行碼存在設定資料夾、重開沿用，開過一次的瀏覽器 30 天內直接進得來；被擋的頁面說明怎麼打開。
- 加：`npx ai-team-kit update`：換到 GitHub 上最新版、npm install、正在上班就用新版重開。

## 0.7.0（2026-11-27）

這版學會了：使用者在 AI 對話框說一句「幫我安裝」就要能用到底——不用 Docker、不用網址、不用打指令，對話框本身就是操作介面。

- 加：一鍵安裝與上班：`npx ai-team-kit setup`（init → npm install → 背景上班）、`start [--background]`、`stop`。
- 加：在對話框操作團隊：`status`、`approvals`、`approve／reject／revise <編號>`、`ask "<要做的事>"`、`asks`；團隊上班時都經過它的本機 API（只聽 127.0.0.1、要金鑰）。專案的 CLAUDE.md／AGENTS.md 有「使用者說的話 → 執行的指令」對照表，給 AI 讀的安裝說明（docs/INSTALL-FOR-AI.md）改成從頭做到尾、缺 Node.js 只問一次。
- 加：內建資料庫 PGlite（不用 Docker、不用 Supabase）：跟 Postgres 同一份程式與 migration；整套 Postgres 測試對 PGlite 全綠。migration 0001 只有 PG13 以前才裝 pgcrypto。
- 加：Telegram 主動收訊息（不需要對外網址）：`telegram setup --token`、第一次印綁定碼；待確認推到 Telegram，回「同意／approve」就執行；其他話交給團隊處理、做完回覆。
- 加：本機網頁儀表板（待確認、團隊、最近做的事、AI 用量；一次性網址換 cookie、寫入要同源）。
- 加：英文語言包（`defineProject({ locale: 'en' })`、`--lang en`、`AITEAM_LANG`）：給老闆的訊息、給 AI 的指示、指令列、office-hub、英文範本（職位說明書、CLAUDE.md、PRD、決定紀錄…）；中英文的回覆都聽得懂。
- 改：`init` 的下一步改成內建資料庫與背景上班；略過 .DS_Store 這類系統檔。測試固定 `AITEAM_LANG=zh-TW`。

## 0.6.1（2026-11-27）

這版學會了：模組直接帶 TypeScript 原始碼，從 GitHub 安裝時不會裝開發用的套件，型別定義要放在正式相依。

- 修：從 GitHub 安裝（`github:baconaiplayer/ai-team-kit`）的專案跑 `tsc` 會找不到 `pg` 的型別而紅燈：`@types/pg` 移到 dependencies。實測：空資料夾 `npx github:…` → `npm install` → `tsc` 綠燈。

## 0.6.0（第一個公開版，2026-11-27）

這版學會了：「五種一定問老闆」不能靠動作名單——每個動作登記時都要自己說屬不屬於五種，花錢一律算；預算要在執行前原子預留，不是做完才記帳。

- 修：沒列在分類表的動作可以繞過五種授權（例：標了 `costs` 的動作或 `publish_post` 設 L3 直接執行）。現在 `ActionHandler.ownerType` 必填（`null`＝不屬於），`costs: true` 一律 spend；沒宣告的 `registerAction` 丟錯、`act()` 回 `owner_type_undeclared`。
- 修：動作名大小寫、前後空白不同可以繞過紅線。動作名、職位說明書工具／紅線／每日上限、專案 `redLinesExtra`／`actionOwnerTypes` 一律限定小寫英數底線。
- 修：員工在 `decision.type` 寫別的種類可以改掉動作本身的分類（退款標成 publish）。動作本身的分類優先；escalate_to_owner 先看後續動作的分類。
- 修：同意後執行的花費沒算進預算、沒給預估金額當 0、先讀再加會一起超支。待確認存預估金額（`agent_approvals.estimated_cost`），同意時用 `reserveBudget` 原子預留（`aiteam.agent_budget_reserve()`），做完照 `result.cost` 多退少補、失敗全退；escalate_to_owner 的花錢後續動作一樣預留。
- 修：任何人都能撤回、同時撤會跑兩次。`revert` 只收決定人；先把那列從 done 搶成 reverted 再跑（`updateActionIfStatus`），失敗改回 done。
- 修：`ownerOverride: true` 誰都能用來跳過總開關。改成 `ownerOverride: { by }`，by 要是決定人。
- 修：同意時沒重查職位說明書（工具拿掉或改 L0 後同意照樣執行）；`executeOwnerApproved` 也擋 L0。
- 修：`owner.listPending` 等處用真實時間、跟核心注入的時鐘不一致（測試過了日期自己變紅）。核心多回傳 `now`。
- 修：CI 結果只認 failure／cancelled，`timed_out`、`startup_failure`、空的結果都被當成「過」，自動推版會推沒測過的版本。現在至少一項 success、其他都是 success／skipped 才算過（`ciConclusion`），其他一律失敗、開修正單。
- 修：比紅燈舊的綠燈晚到會把修正單結案。只有 run_id 不比紅燈那次舊的才結案。
- 修：退版後補上線，舊的那筆退版紀錄會再被算一次（次數一直加到暫停、退版單一直開），補上線的版本真的被退反而抓不到。退版比對改看這期「現在在線上」的 commit（補上線過的看補上線那次）。
- 修：ci-report、site-release 的密碼改常數時間比對（`secretMatches`）；site-release 預設用核心的時鐘。
- 改＋修：地端開發工人改成純 Node（`npx ai-team-kit worker dev`，原本 bash＋python），macOS／Linux／WSL 都能跑；同時補安全：
  - 設定檔只讀不執行（原本 `source`）；金鑰（`KIT_CRON_SECRET`、資料庫連線、API 金鑰）只留在工人，claude 與收尾檢查拿到的是乾淨環境
  - claude 在 Claude Code 沙箱裡跑（`--settings`，沙箱不能用就不跑）：Bash 與它叫起來的程式讀不到金鑰資料夾、寫不到 .git 設定與 hooks、只連得到允許的網域；原生 Windows 沒沙箱要用 WSL2 或明講 `KIT_DEV_SANDBOX=off`
  - 拿掉 `npm run:*`（可以改 package.json 跑任意指令）；擋 curl／wget／WebFetch；任務文字放進資料區塊、明講不是指示
  - claude 跑完比對 .git/config 與 hooks，被動過整輪作廢；工人自己的 git 關 hooks、fsmonitor，commit 帶 --no-verify
  - 只 commit 回報清單裡合格的檔案（不收資料夾、專案外、.git、.env、連結）
- 改：每天備份改成 `npx ai-team-kit worker backup`；備份位置 `KIT_BACKUP_DIR` 任何資料夾都行（不再寫死 Google Drive），保留天數可設定。
- 修：AI 能自己決定自己的風險等級（工作目錄的 change-risk.rules 加一行 `low *` 就全部變低風險、自動推版）。現在核心的高風險規則先看、專案規則改不掉；規則檔讀正式站那個 commit 的（git 範圍模式讀範圍起點；commits.mjs 從 base 取出來），不讀工作目錄；風險判斷用模組自己那份 change-risk.sh，不用專案目錄裡 AI 改得到的那份。
- 修：create.sh／join.sh 把名稱、用途、決定人原封不動換進 aiteam.config.ts 與金鑰檔（引號、換行可以注入程式或設定）。現在擋掉換行、引號、反斜線、$、<>、{}，決定人帳號限英數與 _ . @ -；金鑰改用 Node crypto 產生（原本 openssl 沒裝會退回可猜的時間戳）。
- 改：工作主機的背景工作全部改成純 Node、各平台都能跑：網站自動上線 `npx ai-team-kit worker release`（取代 run.sh＋commits.mjs；改動風險改用 Node 版 `release/risk.ts`，跟 bash 版同一套規則，模型設定 `ai/` 與 `aiteam.config.ts` 也算高風險）。`npx ai-team-kit schedule` 照平台產排程設定檔（macOS launchd、Linux systemd、cron、Windows 工作排程器），只產檔、不載入、印安裝與移除指令；create.sh 改用它，產在 `worker/schedule/<平台>/`。
- 加：自己找 AI、自己接（`detectAi`／`autoModelRouter`／`npx ai-team-kit ai detect`）：登入的 claude／codex／gemini、本機 Ollama／LM Studio／vLLM（或 `KIT_LOCAL_AI_URLS`）、設定檔裡任何一家的 API 金鑰（Anthropic、OpenAI、Google、OpenRouter、DeepSeek、Groq、Mistral、xAI、Together、Fireworks），讀模型清單照大小／名字分到三個難度，排序訂閱 → 本機 → API；`KIT_MODEL_<來源>_<難度>` 可以指定。`init` 預設 `--ai auto` 並列出找到什麼；範本 `ai/models.ts` 改成自動；開發工人 `KIT_DEV_AGENT=auto`（預設，有沙箱驗證過的 claude 優先）。找不到任何 AI 也不會壞。
- 驗證：本機開發工人的 Claude Code 沙箱用真的 Claude（haiku）實測：測試程式讀金鑰檔、寫 git hook、連外網都被擋，AI 用 Read／cat 讀金鑰被權限規則擋，輸出裡沒有金鑰。
- 加：`npx ai-team-kit init`（取代 create.sh／join.sh，純 Node、各平台都能跑）：空資料夾＝新專案、有東西＝只新增不覆蓋；行業包 general／software／ecommerce／content／services；參數一次給完（`--yes`、`--json` 給 AI 助理用）或一題一題問；換變數照檔案種類跳脫。給 AI 助理的安裝說明 `docs/INSTALL-FOR-AI.md`：使用者說「幫我建置 AI 團隊 <網址>」就能裝。
- 改：office-hub 安裝改成 `office-hub setup`（純 Node，取代 office-hub-setup.sh）：常駐服務照平台產（macOS launchd、Linux systemd、Windows 工作排程器），只產檔不載入；`serve` 自己讀 `HUB_ENV_FILE`（不 source）；修 Windows 上 office-hub 指令不會啟動。
- 改：AI 員工的 `.claude/agents/*.md` 由職位說明書產生（`npm run gen:agents`，測試檢查有沒有落後），照角色給最小工具權限（只讀的角色沒有寫檔與 Bash）；選用角色也有。
- 加：開發工人可以換寫程式的 AI 工具（`KIT_DEV_AGENT=claude｜codex｜gemini`，後兩個實驗性）。
- 加：AI 呼叫多記難度、token、有沒有用上、錯誤（migration 0009）；`usageReport`（照難度、模型、員工、任務類型統計次數、成功率、token、金額）與 `difficultyTuning`（只建議，專案自己改 `difficulty.byType`）；每天摘要週一多一段上週 AI 用量。呼叫失敗也記一列但不算額度。健康檢查有付費 API 金鑰不再紅燈（列出哪幾家有）；`aiPolicy: { subscriptionOnly: true }` 的專案照舊紅燈。
- 修：收件匣「請老闆決定」但沒有後續動作的，原本被當做完結案、老闆看不到；改成新出路 `needs_owner`（任務 failed＋升級紀錄＋老闆通報，`createInbox({ alerts })`）。
- 修：老闆會議投票：另一位決定人離開後照在場的票執行（tick 會重算）；「繼續討論」清掉之前的票；議程寫入加樂觀鎖（migration 0010）；同一件只執行一次。AI 判讀的「同意」要先確認才執行。
- 修：會議室散會整理出錯不再永遠佔住；只有決定人或主持人能散會；五種授權的會議待辦同意後真的派出去（後續動作 delegate_task）。
- 修：PM 對話「第 N 件同意」照上次列給他看的清單對（30 分鐘內），不會對到重算後的別件。
- 修：PM 規劃花錢／動客人權益的那件，送決定人失敗不再記成「送過了」。
- 修：同意後執行或寫紀錄出錯，不再留下「已同意卻沒有執行紀錄」；`core.reconcileApprovals()`（收件匣巡查每場跑）把同意超過 15 分鐘還沒執行紀錄的補成 failed、通報老闆、不重來（避免重複花錢）。
- 改：套件改名 `@baconaiplayer/ai-team-kit`；README 改寫成給使用者看（中英）；MIT 授權；`AGENTS.md`。
- 加：依任務難度挑模型（`models/`）：`classifyDifficulty`（派工時標的 → 任務類型 → 關鍵字 → 長度，失敗過升級，純規則）、`createModelRouter`（難度 → 各家混用的模型清單、掛了換下一個、往上一級找、每級回答長度上限）、接頭 `anthropicProvider`／`openaiCompatibleProvider`（OpenAI、OpenRouter、DeepSeek、Groq、Ollama、LM Studio…）／`geminiProvider`／`cliProvider`（訂閱的 CLI）。`AiRunner` 多 `difficulty`（舊的 `tier` 照舊能用）；收件匣規劃照任務難度、第二次升一級；PM 派工（delegate）可以標難度；本機開發工人照難度挑模型。範本 `templates/ai/models.ts`、`aiteam.config.ts` 多 `difficulty`。
- 加：在聊天軟體回覆就能決定待確認（`createChatApprovals`）：Telegram、LINE、Slack 的入口各自驗簽章；聊天帳號要綁定決定人（設定或一次性綁定碼）；要對到哪一件（回覆那則或寫編號）；「詳情」列出實際會執行的動作與參數。待確認通知多一句「回覆這則同意或駁回」。範本 `templates/api/chat-webhook.route.ts`。
- 加：通知接頭 `telegramSender`（Telegram Bot）、`slackSender`（Slack Incoming Webhook）、`webhookSender`（任何網址：Discord、Teams、自己的服務），跟 LINE、Email 一樣可以同時接好幾個。
- migration 0008：`agent_approvals.estimated_cost`、`agent_budget_reserve()`。

**升級要改的地方**（專案配合改）：
1. 每個 `registerAction` 補 `ownerType`（不屬於五種寫 `null`）；花錢的標 `costs: true`。
2. 花錢的 `act()` 一定要帶 `estimatedCost`（> 0）；花錢的動作一律送待確認（原本 L2／L3 的會變成等同意）。
3. `ownerOverride: true` 改成 `ownerOverride: { by: '<決定人帳號>' }`；`revert(id, by)` 的 by 要是決定人。
4. 跑 migration 0008～0010。
5. 套件名稱改成 `@baconaiplayer/ai-team-kit`（import 跟著改）。
