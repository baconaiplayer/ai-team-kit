---
date: 2026-11-12
project: origin
source: incident
rule: 對話框（PM 對話、會議）在手機「加到主畫面」的 App 裡，輸入框與鍵盤的位置要在 iPhone 模擬器實測，不能只看桌機瀏覽器或縮窗
why: 加到主畫面的網頁 App 沒有網址列、底部有 Home 列安全區，鍵盤打開時輸入框會被擋或離鍵盤一大段；桌機縮窗看不出來
scope: generic
touches: [docs/office-interface.md]
status: new
kit_pr: ""
---

辦公室與對話框是專案自己的畫面，模組只寫在這裡提醒；專案的冒煙測或前台測試員要有一條「手機主畫面 App 打開對話框、點輸入框」的檢查。
