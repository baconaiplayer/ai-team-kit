# AGENTS.md

給在這個 repo 裡工作的 AI 助理看。 For AI coding agents working in this repo.

- **使用者要你「建置 AI 團隊」（在別的資料夾裝這套）** → 照 [docs/INSTALL-FOR-AI.md](docs/INSTALL-FOR-AI.md)。不要改這個 repo。
  If the user wants the AI team installed in their own project, follow docs/INSTALL-FOR-AI.md and do not modify this repo.
- **開發這個模組本身**：
  - TypeScript（Node 20、ESM），測試 vitest：`npm run ci`（型別＋測試＋掃描）要全綠才 commit。
  - 註解與給人看的字用繁體中文（台灣用語）。
  - Store 有記憶體版與 Postgres 版（`packages/core/store/memory.ts`、`pg.ts`），改資料一定兩邊都改；改表就加新的 migration（`migrations/aiteam/`，只加不改，同一支寫 GRANT）。
  - 改了職位說明書（`templates/agents/`）跑 `npm run gen:agents`。
  - 五種授權（花錢、刪資料、權限帳號、客人權益、對外公開）一律經過 `act()` 送待確認；不要寫任何繞過它的路。
  - 不 push；改完只 commit。
