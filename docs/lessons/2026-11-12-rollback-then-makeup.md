---
date: 2026-11-12
project: origin
source: owner
rule: 自動退版之後不等老闆：技術長找原因、先加一個會抓到這個問題的測試再修，24～48 小時內自動補上線；同一件退兩次重新檢討做法、三次暫停排下一期
why: 退版後如果只停在「已退回」，那期的東西就一直卡著；不加測試，修好的同一個錯下次還會再上去
scope: generic
touches: [core/release/rules.ts, core/release/server.ts]
status: ported
kit_pr: ""
---

問題修正（fixTaskTypes）不分風險自動推、高風險的挑離峰；這也是老闆 11/12 的原話「我要自動修正並自己找時間推正」。
