# Lessons

What each project learns, one file per lesson: `YYYY-MM-DD-<short-code>.md`. Tidied once a week; generic ones move into the kit (always with tests), and afterwards get `status: ported` and `kit_pr` filled in.

## Fixed header fields

```yaml
date: 2026-11-12
project: demo
source: owner | pm_review | built_tool | duty_gap | incident   # owner correction / PM review / tool the CTO built / duty gap / incident
rule: One-sentence rule (an AI can understand and follow it)
why: One-sentence reason (put the owner's own words here)
scope: generic | project      # only generic ones move into the kit
touches: [packages/core/agentCore, templates/CLAUDE.md]   # where in the kit to change (generic only)
status: new | ported | rejected | n/a
kit_pr: ""
```

## Rules

- No personal data, keys or URL parameters; scrub personal data before it leaves the project (K3-6 `scrubPii()`).
- One lesson, one thing; write the rule as a sentence someone can follow, not a reflection.
- Don't delete a replaced rule; set `status: rejected` and say in `why` what replaced it.
