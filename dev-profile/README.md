# Josh’s dev profile

Open Rex on the Mac. Type a capital letter in a shell or find it in the Work palette on either machine. **F** is the everyday starting point. **Continue a session** brings an existing plan to either computer without looking up an ID.

| Command | Agent runs on | What opens |
| --- | --- | --- |
| `L` | M5 | Stock agent and small shell with direct execution |
| `F` | Hive VPS | Focused agent and a shared plan in the right fifth |
| `D` | Hive VPS | Persistent Deep agent pinned to one plan |
| `F --local` or `D --local` | M5 | Local execution with the same Hive plan |
| `F --offline` | M5 | Local execution and a separate file plan without Hive |

Codex is the default. Choose Claude Code or Pi by name. `--dry-run` previews a route. `--background` leaves your selection alone. A title labels a session. Only `D --task` submits a new brief in these three shortcuts. Keep secrets out of command arguments. Handoff work waits for any required login or approval.

```sh
L claude "Small edit"
F pi "Menu review" --cwd ~/infinity/arc
F --local "Run a Mac check"
D "Review" --task "Verify the selected work and report any issues." --dry-run
```

## Move between computers

1. Start **F**. The pane shows Scope, Build, Verify and Finish until the agent writes the steps for your first request.
2. Choose **Continue a session** in Rex. Choose Focused on Hive, Focused on M5, Deep on Hive or Just the plan. The last option attaches a viewer without an agent. An active terminal on the chosen host is reused. A Deep assignment keeps its current owner even if the other computer requests it.
3. From an attached session, **D** takes the current plan. A standalone D starts fresh. Use `--fresh` to ignore an inherited session. For explicit selection, run `buildplan sessions` and use `F --session ID`, `F --local --session ID` or `D --session ID --plan KEY`. To leave a task on Hive before the Mac sleeps, confirm the Hive agent received the task. A plan marker alone cannot run work.
4. Finish a plan and it collapses to one line. For another topic use `buildplan new "Title"` or `buildplan quick "Title" "First step" "Second step"`. Activate a prior plan with `buildplan use KEY`. Each pane can browse independently.
5. `q` closes a viewer. `buildplan end` deliberately clears the session and discards temporary plans except ongoing handoffs. Saved work stays readable with `buildplan --session ID list --all` and `buildplan --session ID -p KEY show`. Ended sessions cannot accept new work. Closing a tab or losing a connection leaves the session intact.

**What travels** is the plan, the project reference and the location of live Rex terminals. Crossing computers opens a separate CLI unless a terminal is already running there. Conversation history, uncommitted files, credentials and local model processes stay where they are. Arc maps between `~/infinity/arc` on M5 and `~/arc` on Hive. An agent gets the starting commit and a warning about changed files when available. Verify the project base before editing. Use `--cwd` with an absolute directory when needed.

A disconnected pane keeps its last confirmed view read-only and refreshes on reconnect. Hive failures never silently start a local agent. For independent offline work, use `F --offline`. Later, `F --plan KEY` explicitly imports a copy of a local outline into a new shared session. With `--session ID`, `--plan KEY` chooses an existing shared plan. There is no background file synchronization.

## Use the plan

- **↑↓** move, **Enter** opens details, **n** jumps to the next step, **Space** checks or reopens it. **b** browses plans, **← →** page through them, **Esc** returns, **?** shows editing help.
- `dev-profile here` prints your mode, host, folder and next step. `dev-profile snippet` prints the [agent orientation](HERE.md). It is also available as an [optional skill](skills/build-plan/SKILL.md).
- `buildplan here`, `list` and `show` read progress. `buildplan check 01 02` uses continuous step numbers. Use `uncheck 02` to reopen. Pipe phased Markdown to `buildplan write`. For a deliberate replacement, read the latest plan revision and supply `--revision N`. Retry the same edit with the same `--request KEY` and revision.
- `buildplan import NAME FILE.md` adds a read-only snapshot with a source reference. `buildplan --local link NAME FILE.md` follows a file on this machine. A personal checkmark never substitutes for repository verification or a delivery receipt.
- `buildplan open` attaches the pane to an ordinary terminal. Keep old file plans with `buildplan --local open KEY`. From a background process specify the exact Rex block with `buildplan --session ID --block BLOCK_ID open`. Ghostty can still show a plan manually.
- Rex uses lowercase action names. Try `rex do f preview=true` in a terminal. Other actions include `l`, `d`, `f_local`, `d_local`, `work_resume` and `buildplan`. Pass both `-s SESSION_ID` and `-b BLOCK_ID` outside the foreground terminal.

## Where things live

| Job | Starting point |
| --- | --- |
| Coordination | `orch cc arc`, `orch pi arc` and `orch codex arc` use Hive. Add `--local` for M5 or `--print` for a preview. The Mac ORCH and CORD actions share the launcher. CORD opens a selected workload after checking ownership. Work units keep their own acceptance and release process. |
| Tools | Executor connects to tools and Agent Core. The Mac map starts at `~/agent-core/executor/Field-Guide.html`, `~/agent-core/primitives` and `~/source/executor`. |
| Terminals | Rex uses `~/.config/rex/init.lua`. Host integrations live in `~/rexconfig`. The fork and SDK are under `~/source/rex`. Ghostty uses `~/.config/ghostty/config`. |
| M5 | zsh, `~/bin`, `~/.local/bin`, Homebrew, Git, gh, Bun, Node, rg, jq, fzf, Zed, VS Code, Cursor and OrbStack. Local models keep their existing setup. |
| Hive | The separate `dev-profile-sessions` user service runs the `planSession` Rivet actor pool. A working session owns its plan rows, revisions, request receipts and terminal assignments. The app and build workers keep their original services. |

**Light can run commands without approval.** Use trusted files. Codex bypasses sandbox and approvals, Claude Code skips tool permissions and Pi uses stock direct tools. Light suppresses personal instructions, skills, hooks and MCP by default. `L codex --executor` opts into the existing Executor helper and policies. Agent sign-in stays on each host. Focused and Deep use normal host permissions and an orientation. The CLI gives the plan to the agent, which is responsible for updating it.

## Install and maintain

Source lives at `~/dotfiles/dev-profile` on the M5, also available as `~/dev-profile`. Run `npm ci --ignore-scripts --no-fund --no-audit`, then `./install --preview`. Run `hostguard` before installation, reload or deployment. Respect NO-GO. The Mac install uses `./install`, then `rex --autostart=false config reload`. Previous files live in `~/.local/state/dev-profile/backups`. The installer preserves customized launchers.

The two machines need Rex, Bun, Node, npm, jq and the chosen agent CLIs. M5 also uses Python 3 and the configured Rex host `hive`. Hive reaches the Mac via `ssh://m5` while the Mac is reachable. The service uses the existing private Rivet endpoints in `~/.config/rivet/m5.env` and `~/.config/rivet/node.env`. The shared session signing key is private to these installations. Keep credentials and keys outside Git.

From M5 use `./sync-hive --preview` for the file list. `./sync-hive --server` provisions the dedicated actor runtime and restarts only its service. `./sync-hive --pilot` stages a separate client and checks Rex configuration. `./sync-hive` activates the verified runtime and palette. The transfer checks hostguard, uses Rex, compares the bundle digest and removes its transfer session. Work on the Mac source. Hive’s runtime is under `~/.local/share/dev-profile` with the server in `dev-profile-server`.

The local store under `~/.local/share/buildplan` contains file plans, terminal bindings and confirmed views. Existing Claude plan directories remain linked on M5. The Light sign-in area is `~/.local/state/dev-profile/light`. Never copy a whole agent home to move a plan.
