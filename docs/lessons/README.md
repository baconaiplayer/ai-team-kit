# 教訓（lessons）

每個專案學到的事，一則一個檔：`YYYY-MM-DD-<短代號>.md`。每週整理一次，通用的搬進模組（一定附測試），搬完回填 `status: ported` 與 `kit_pr`。

## 開頭固定欄位

```yaml
date: 2026-11-12
project: demo
source: owner | pm_review | built_tool | duty_gap | incident   # 老闆糾正／PM 回顧／技術長補的工具／職責缺口／事故
rule: 一句話規則（AI 看得懂、可以照做）
why: 一句話原因（老闆原話放這裡）
scope: generic | project      # 通用的才搬進模組
touches: [packages/core/agentCore, templates/CLAUDE.md]   # 要改模組哪裡（generic 才填）
status: new | ported | rejected | n/a
kit_pr: ""
```

## 規矩

- 不放個資、金鑰、網址參數；離開專案前先過去個資（K3-6 的 `scrubPii()`）。
- 一則只講一件事；規則寫成可以照做的句子，不寫心得。
- 被取代的舊規則不刪，改 `status: rejected` 並在 `why` 寫被誰取代。
