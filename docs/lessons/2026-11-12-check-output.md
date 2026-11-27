---
date: 2026-11-12
project: origin
source: owner
rule: 員工的對外產出送出前先對照現況檢查（事實檢查器由專案註冊、決定紀錄的 check 欄位自動擋禁用詞），錯了帶問題重寫一次、還錯就不發；PM 類產出由上級交叉審查
why: 老闆 2026-11-12：PM 員工產出常跟現況對不上（公告寫還沒開放的功能、用了禁用詞），都是老闆才抓到
scope: generic
touches: [core/memory/checkOutput.ts, core/memory/decisions.ts, core/inbox/inbox.ts, decisions/]
status: ported
kit_pr: ""
---

第一版（0.2.0）做了框架：`createOutputChecker`（決定紀錄 check 欄位＋專案註冊的檢查器）、收件匣對 output 類工具自動檢查、`withOutputCheck`。
還沒做：交叉審查（PM 產出由上級審、內部稽核每週抽查公開內容派 content_fix）——之後補上（已在 0.3.0 做完）。
