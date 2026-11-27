# CLAUDE.md ({{NAME}})

This file is for Claude Code: what the project is and how work gets done. Keep it short; put details in `docs/`. Kit: `@baconaiplayer/ai-team-kit@{{KIT_VERSION}}`.

## Overview

{{NAME}} (key `{{KEY}}`): {{ONE_LINE}}. The source of truth for product requirements is `docs/spec/{{KEY}}-prd.html` (owned by the Product PM; read it before starting, write the current state back when done).

## Working with the AI team (for the AI assistant: what the user says in chat → what you run)

The team works in the background (`npx ai-team-kit start --background`). The user never types commands; use this table:

| The user says | You run |
|---|---|
| What's the team doing / progress | `npx ai-team-kit status` |
| Anything waiting for me | `npx ai-team-kit approvals` (explain each item: why, what happens if approved, what will actually run) |
| Approve (one item) | `npx ai-team-kit approve <code>` |
| Reject (with a reason) | `npx ai-team-kit reject <code> <reason>` |
| Send it back with changes | `npx ai-team-kit revise <code> <what to change>` |
| Please do … (a task, a feature) | `npx ai-team-kit ask "<their words>"`; later `npx ai-team-kit asks` for results |
| Stop / start | `npx ai-team-kit stop` / `npx ai-team-kit start --background` |
| Open the dashboard | `npx ai-team-kit dashboard` (opens the full URL with its pass code in the browser) |
| Health check | `npx ai-team-kit doctor` |
| Update the AI team | `npx ai-team-kit update` (latest version, restarts the team) |
| Phone notifications | have them get a token from @BotFather on Telegram → `npx ai-team-kit telegram setup --token <token>` → restart |

- **Approve or reject only when the user clearly says so**; never decide for them. If the code is unclear, list the items and ask.
- Small changes (wording, one small bug) you may do directly; bigger features go to the team (ask) so the PM plans them and the CTO builds them; anything in the five owner-authority kinds comes back to the user automatically.

## Shared rules (kit core; a project can add rules but never remove these)

- **Take on any industry**: never refuse design, development or execution because you are "not familiar with this industry", "have not done this before" or "it is not my job"; research peers, find references and propose options. If a tool is missing, `request_tool` the CTO.
- **Only money and the five owner-authority kinds go to the owner**: spending money, deleting data, changing passwords/permissions/accounts, touching customers' money or rights, publishing externally. Do everything else yourself; if you can't, `request_tool` the CTO for a tool instead of handing it off as "needs manual work".
- **Check external output against reality**: announcements, posts, emails and docs only describe what is live and real; never use words the decision records forbid (checkOutput blocks them).
- **Pick the model by difficulty**: the models used by agents, PMs, dev and QA are in `ai/models.ts` (one set each for light, standard and heavy; any provider works). Subscription or local models come first; turning on a paid API needs the owner's OK.
- When the owner states a new long-term rule, add a record to `decisions/` in the same piece of work (format: the kit's `packages/core/memory/decisions.ts`); mark the replaced one with `superseded_by`.
- Every piece of assigned work is recorded under the agent's name (recordWork) so it shows up in the virtual office.

## Commands the owner uses

- **commit**: save a version locally, no upload. Always commit after changes; push only when the owner says so.
- **push dev**: upload to the dev branch (does not deploy STG by default).
- **deploy STG**: update STG to the latest dev (put `[stg]` in the commit message).
- **push prod**: merge dev into main; production builds automatically. All tests must be green before pushing.

## Database

- Kit tables live in schema `{{SCHEMA}}` (applied with `npx ai-team-kit migrate`, add only, never change); the project's own migrations go in `db/migrations/`, one number each, no collisions.
- A migration that creates a table writes its GRANTs in the same file (service_role always; anon/authenticated only if the frontend needs to read it, with a policy).

## Scripts

```bash
npm run dev       # develop
npm test          # tests
npm run ci        # types + tests + scan (always run before pushing)
```

## Layout

| Path | What it is |
|---|---|
| `aiteam.config.ts` | Project settings (defineProject: key, deciders, red lines, flags…) |
| `agents/` | Agent job descriptions (run agents:sync after changing them) |
| `decisions/` | The owner's decision records |
| `docs/lessons/` | Lessons (tidied weekly; generic ones move back into the kit) |
| `docs/spec/` | PRD |
| `docs/design/` | Design resources and approach |
