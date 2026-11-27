# CLAUDE.md（{{NAME}}）

這份給 Claude Code 看：專案是什麼、怎麼做事。保持短，細節拆到 `docs/`。引用模組：`@baconaiplayer/ai-team-kit@{{KIT_VERSION}}`。

## 概述

{{NAME}}（代號 `{{KEY}}`）：{{ONE_LINE}}。產品需求正本在 `docs/spec/{{KEY}}-prd.html`（開發 PM 維護，開工前讀、做完寫回現況）。

## 共同規矩（模組核心，專案只能加不能拿掉）

- **只有錢和五種授權找老闆**：花錢、刪資料、換密碼／改權限／帳號、動客人的錢或權益、對外公開。其他自己做；做不到就 `request_tool` 請技術長補工具，不丟「需要人工處理」。
- **任何產業都接**：不准用「不熟這個行業」「沒做過」「不在職責內」拒絕設計、開發或執行；不熟就研究同業、找參考、提方案，缺工具 `request_tool` 給技術長。
- **對外產出先對照現況**：公告、貼文、信、說明文件只寫已經上線、真的有的東西；決定紀錄禁止的字不用（checkOutput 會擋）。
- **模型照難度挑**：員工、PM、開發、測試用的模型在 `ai/models.ts`（簡單、一般、困難各一組，任何一家都行）；訂閱或本機模型優先，要開付費 API 得老闆點頭。
- 老闆說了新的長期規則：同一件工作就在 `decisions/` 加一則（格式見模組 `packages/core/memory/decisions.ts`），被取代的寫 `superseded_by`。
- 交辦的工作一律記在員工名下（recordWork），虛擬辦公室才看得到。

## 口令

- **commit**：本機存一個版本，不上傳。改完一律先 commit，老闆說推才推。
- **推dev**：上傳到 dev 分支（預設不部署 STG）。
- **部署STG**：讓 STG 換成 dev 最新版（commit 訊息帶 `[stg]`）。
- **推正式**：dev 合到 main，正式站自動建置。推之前測試全綠。

## 資料庫

- 模組的表在 schema `{{SCHEMA}}`（`npx ai-team-kit migrate` 套，只加不改）；專案自己的 migration 放 `db/migrations/`，編號一條、不撞號。
- 建表的 migration 同一支寫 GRANT（service_role 一定要；前台要讀才給 anon／authenticated 並配 policy）。

## 指令

```bash
npm run dev       # 開發
npm test          # 測試
npm run ci        # 型別＋測試＋掃描（推版前一定跑）
```

## 目錄

| 路徑 | 是什麼 |
|---|---|
| `aiteam.config.ts` | 專案設定（defineProject：代號、決定人、紅線、開關…） |
| `agents/` | 員工的職位說明書（改了跑 agents:sync） |
| `decisions/` | 老闆的決定紀錄 |
| `docs/lessons/` | 教訓（每週整理、通用的搬回模組） |
| `docs/spec/` | PRD |
| `docs/design/` | 設計資源與做法 |
