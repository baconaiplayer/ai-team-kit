---
date: 2026-11-12
code: check-output
rule: "Before anything goes out, check it against reality: only describe what is live and real, never use words the decision records forbid; if the check fails, rewrite once to fix the issues, and if it still fails, don't publish"
why: "The owner, 2026-11-12: PM agents' output often didn't match reality (announcements about features not open yet, forbidden words), and only the owner caught it."
scope: generic
applies_to: []
priority: 9
superseded_by: ""
---

The project registers its own fact checkers in checkOutput (e.g. is the feature live, which phase is open now); for words the owner has corrected, write a decision record with check.forbid so they are blocked automatically from then on.
