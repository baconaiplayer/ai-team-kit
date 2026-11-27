# 範本

每個專案開的時候複製一次、之後專案自己改（`npx ai-team-kit init`）。換掉 `{{KEY}}`、`{{NAME}}`、`{{SCHEMA}}`、`{{KIT_VERSION}}`、`{{ONE_LINE}}`。

| 路徑 | 是什麼 | 狀態 |
|---|---|---|
| `CLAUDE.md` | 骨架（共同規矩、口令、資料庫規則、目錄） | 0.2.0 |
| `agents/_common.ts` | 每位員工都有的共同規矩（模組 CORE_RULES） | 0.2.0 |
| `agents/{design_lead,ux_designer,visual_designer}.ts` | 設計部三位的職位說明書 | 0.2.0（動作的手是 K3-1） |
| `docs/design/設計資源與做法.md` | 設計資源與做法（frontend-design、shadcn/ui、電商骨架、三個方向） | 0.2.0 |
| `.claude/settings.json` | 預設打開 frontend-design 外掛 | 0.2.0 |
| `docs/spec/prd.html` | PRD 骨架（開發 PM 第一天照它排 4 期） | 0.2.0 |
| `docs/pm/{dev,ops}-existing.md` | 「已經有、不要再當新功能做」清單 | 0.2.0 |
| `api/ai-local.route.ts`、`api/ci-report.route.ts` | 地端工人與 CI 回報的 API 範本（Next.js） | 0.2.0 |
| `ai/models.ts` | 任務難度 → 模型（各家混用） | 0.6.0 |
| `worker/schedule/<平台>/` | init 產的背景排程設定檔（`npx ai-team-kit schedule`；工人本身是模組的 `worker dev／release／backup`，跟著版本升級） | 0.6.0 |
| `.github/workflows/tests.yml` | 測試＋回報 AI 團隊 | 0.2.0 |
| `scripts/agents-sync.ts` | 職位說明書 → 資料庫 | 0.2.0 |
| `change-risk.rules` | 專案自己的改動風險規則 | 0.2.0 |
| 其他基本班底職位說明書、`.claude/agents/{{KEY}}-*.md`、`aiteam.config.ts`、團隊守則、路由表 | | K3-4 |

## 0.3.0 補上

| 路徑 | 是什麼 |
|---|---|
| `aiteam.config.ts` | 專案設定（defineProject） |
| `agents/*.ts` | 基本班底 18 位職位說明書（都接 `_common.ts` 的共同規矩）；`agents/index.ts` 列出全部 |
| `agents/optional/*.ts` | 選用角色庫（社群、內容、SEO、成長、短影音、廣告、客服、會員經營），要開就加進 `agents/index.ts` |
| `.claude/agents/{{KEY}}-*.md` | 工作主機上 PM 派工用；`<!-- ai-team-kit:begin -->`～`end` 那段由模組管，其他是專案自己的 |
| `docs/團隊守則.md`、`docs/路由表.md`、`docs/lessons/README.md` | 守則、派工路由、教訓格式 |
