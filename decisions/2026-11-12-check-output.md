---
date: 2026-11-12
code: check-output
rule: "對外產出送出前先對照現況：只寫已經上線、真的有的東西，不用決定紀錄禁止的字；檢查沒過照問題改寫一次，還不過就不發"
why: "老闆 2026-11-12：PM 員工的產出常跟現況對不上（公告寫還沒開放的功能、用了禁用詞），都是老闆才抓到。"
scope: generic
applies_to: []
priority: 9
superseded_by: ""
---

專案把自己的事實檢查器註冊進 checkOutput（例：功能有沒有上線、目前開放到第幾期）；老闆糾正過的字，寫一則決定紀錄帶 check.forbid，以後自動擋。
