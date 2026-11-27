---
date: 2026-11-12
project: origin
source: owner
rule: 會議對話框不放任何按鈕，決定、跳過、再討論、散會全部用講的；真人說話一定有人回；按鈕只在會外的待確認清單
why: 會議裡放按鈕，老闆按完就走、討論斷掉；也會跟會外清單同時決定同一件
scope: generic
touches: [core/meeting/agenda.ts, core/meeting/meeting.ts, core/meeting/rooms.ts]
status: ported
kit_pr: ""
---

0.3.0 已經照做；0.4.0 把同一套套到討論會議與團隊會議，決定詞補「照這個做／照做／不用／放棄」，「不要照做」這種否定句交 AI 判斷。
