---
name: build-plan
description: Create or resume a live phased build plan for a Rex terminal with the buildplan CLI. Use when Josh asks for a phased checklist, a progress pane, updates to a plan, or a handoff in Focused or Deep mode.
---

# Live build plan

1. Run `dev-profile here` inside the assigned session. For a supplied key, run `buildplan -p KEY here` and `buildplan -p KEY show --all`. Use the supplied key on every update, especially in background processes. Open a pane only when requested and use the explicit target `buildplan --block BLOCK_ID open KEY`. Never infer another window from ambient Rex variables.
2. Follow a repository plan directly with `buildplan link NAME FILE.md` and open that key. When a plan is linked, its Markdown file owns the steps. Edit the file and preserve unrelated work. For an existing editable plan, preserve progress. Only replace an existing outline after reconciling its steps and supplying the revision from `show --json` via `write --revision N`.
3. For a fresh starter, turn the requested outcome into a concrete plan. Keep each verb-led headline short. Put details after a space, a vertical bar and another space. Order dependencies first, keep independent work distinct, include verification and authorized delivery.

```sh
buildplan -p KEY write <<'PLAN'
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

4. Check only verified work with `buildplan -p KEY check 01 02`. Numbers run across phases. Use `uncheck 02` for a reopened step. Use `here` before handoff and distinguish completed work, blockers and pending review. The pane is a progress view. Repository acceptance and delivery rules still apply.
