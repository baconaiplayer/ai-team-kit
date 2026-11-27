---
date: 2026-11-12
project: origin
source: owner
rule: PM 與會議主持人的產出（計畫、結論、公告）送出前一律對照現況；修之前先重查一次，別人已經改好就結案，不浪費一次自動重試
why: PM 產出常寫還沒上線的功能；修正單排隊時常常已經被別人改好，照樣重寫一次會把對的改壞
scope: generic
touches: [core/quality/index.ts, core/meeting/rooms.ts]
status: ported
kit_pr: ""
---

散會整理也過 checkOutput（kind pm_plan），不過帶問題重寫一次，還不過就不派待辦、總結寫「結論沒過品質檢查，請再討論一次」。
