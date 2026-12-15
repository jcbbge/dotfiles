---
name: build-plan
description: Create or resume a live phased build plan for a Rex terminal with the buildplan CLI. Use when Josh asks for a phased checklist, a progress pane, updates to a plan, or a handoff in Focused or Deep mode.
---

# Live build plan

1. Run `dev-profile here`. If Josh supplied an ID, use `buildplan --session ID here`. In background processes keep the explicit ID and add `-p KEY` for a pinned plan. Find sessions with `buildplan sessions`. Only open a requested pane against a known terminal using `buildplan --session ID --block BLOCK_ID open`.
2. A shared working session can hold many plans. Resume the current one when it fits. For the next topic use `buildplan new "Title"` or `buildplan quick "Title" "First step" "Last step"`. Stay on the assigned plan in Deep. On a disconnected session keep the last view read-only. Keep offline plans local with `buildplan --local -p KEY`.
3. For a fresh starter, turn the requested outcome into a concrete plan. Keep each verb-led headline short. Put details after a space, a vertical bar and another space. Order dependencies first, keep independent work distinct, include verification and authorized delivery.

```sh
buildplan --session ID -p KEY write <<'PLAN'
# Search
## Phase 1 — Scope
- [ ] Trace the search | Identify which records this view must include.
## Phase 2 — Build
- [ ] Add the filter
## Phase 3 — Verify
- [ ] Check matches
- [ ] Check empty results
PLAN
```

4. Check only verified work with `buildplan --session ID -p KEY check 01 02`. Numbers run across phases. Use `uncheck 02` for a reopened step. Use `here` before handoff and distinguish completed work, blockers and pending review. The pane is a progress view. Repository acceptance and delivery rules still apply.
5. Replace existing work only after a fresh read and reconciliation, using the plan revision with `write --revision N`. A shared `import NAME FILE.md` is a read-only snapshot. Edit linked files at the source. Leave completed plans collapsed. Use `buildplan end` only when Josh asks to clear this session. Saved keys remain in `buildplan --session ID list --all`. Ongoing handoffs continue on their pinned plans.
