# Josh’s dev profile

Use Rex every day. Launch from the M5 command palette by letter, or type a capital letter in a Mac shell. Each creates a new session, starts Codex and leaves the agent focused.

| Key | Where | What opens | Best for |
| --- | --- | --- | --- |
| **L** Light | M5 | Stock agent above a small shell | A quick fix, utility or one-off |
| **F** Focused | M5 | Usual agent with a 20% plan pane | Working together on a project |
| **D** Deep | Hive VPS | Persistent remote agent with its own plan | Handing off an outcome and returning later |

### Start

```sh
L
L claude "Quick fix"
L pi
F "Catalog work"
F claude "Browse the data" --cwd ~/infinity/arc
F --plan rosie-culinary
D
D pi "Review" --cwd /home/jrg
D "Review" --task "Check the selected project and report the three biggest gaps." --dry-run
```

Add `--dry-run` to preview the route or `--background` to keep your current selection. A title labels the session. Only `D --task "…"` submits text as an initial request. Keep secrets out of command arguments. Select the correct VPS checkout with an absolute `--cwd`. Without it Deep starts in the VPS home. Login, trust, permissions and service availability still apply. Reopen a running handoff on the Hive server in Rex. A new D starts a new agent. `--plan KEY` reuses a checklist on the destination host, never a conversation.

Rex’s internal action names are lowercase. The same commands work as `rex do l`, `rex do f agent=pi name=Catalog`, `rex do d`. Use `preview=true` to check the route. In a background process supply both `-s SESSION_ID` and `-b BLOCK_ID`. An ordinary tab stays ordinary. Add a plan with the **Open or reuse a build plan** action or `buildplan open "My plan"`.

**Light can run commands without approval.** Only use it on trusted files in an isolated environment. Codex bypasses its sandbox and approvals. Claude Code skips tool permissions. Pi uses its stock direct tools. Light skips personal instructions, hooks, custom skills and MCP by default. `L codex --executor` opts in to the configured Executor connection. It reuses the existing helper and tool policies. First-use trust and sign-in screens still belong to the CLI. No other launch inherits the Light flags.

### Live plan

Focused and Deep start with Scope, Build, Verify and Finish. The agent receives the [short orientation](HERE.md) asking it to turn the first brief into concrete steps, then update them as it verifies work. This relies on the agent following the instructions. Use [the optional skill](skills/build-plan/SKILL.md) for another harness. `dev-profile snippet` prints the reusable text. Replace `{{mode}}` and `{{plan}}` when using it manually.

- Press **↑↓** to move, **Enter** for detail, **n** for the next step, **Space** to check or reopen, **?** for help, **q** to close just the plan pane.
- Run `dev-profile here` for the host, folder and next step. Use `buildplan list` to find a key. Use `buildplan -p KEY here` from a different pane on the same host.
- `buildplan -p KEY check 01 02` follows the continuous numbers in the pane. `uncheck 02` reopens a step. Older phase.step commands such as `done 2.1` still work.
- `buildplan link NAME FILE.md` follows a phased Markdown checklist. Edit the source file. `buildplan open rosie-culinary` shows the original seven-phase Rosie plan on the M5. The older `arc-rosie` checklist is separate.
- In a terminal outside a session, target the exact pane with `buildplan --block BLOCK_ID open KEY`. Ghostty can still open the same viewer manually with `buildplan open KEY`.

### Where things live

| Job | Start here |
| --- | --- |
| Everyday work | Rex app and `~/.config/rex/init.lua`. This profile owns the four Work actions in `buildplan.lua`. |
| Terminal fallback | Ghostty and `~/.config/ghostty/config`. No automatic launches. |
| Shell | M5 zsh, `~/.zshrc`, `~/bin` and `~/.local/bin`. |
| Agents | Codex, Claude Code and Pi. The shortcuts use upstream Pi so it can receive the plan brief. Ordinary `pi` keeps its own isolation wrapper. |
| Shared tools | Executor connects agents to tools and Agent Core. See `~/agent-core/executor/Field-Guide.html`, `~/agent-core/primitives/` and `~/source/executor` on the Mac. |
| Rex development | `~/rexconfig` for host integrations. `~/source/rex/MAP.md`, `docs/` and `rex-sdk/` for the API and fork. No custom SDK build required. |
| Handoffs | Deep runs on Hive. Use the existing Rivet client for explicitly assigned work units. Starting D does not create a unit, merge or deploy anything by itself. |
| Workstation tools | Homebrew, Git and gh, Bun and Node, rg, jq and fzf. Available editors include Zed, VS Code and Cursor. OrbStack supplies local containers. |

### Install and maintain

The source is `~/dotfiles/dev-profile` on the M5. `~/dev-profile` is a shortcut. Run `./install --preview` first. The Mac installer needs Python 3, Bun at `~/.bun/bin/bun`, Rex on PATH and the selected CLIs. Check `hostguard` before installation and reload, respect NO-GO, then run `./install` and `rex config reload`. It checks Rex configuration before changing files. Backups live in `~/.local/state/dev-profile/backups`, outside Git. Repeat installs leave matching links alone.

Plans live under `~/.local/share/buildplan` on each host. On the Mac the plans and sessions directories link to the existing Claude store. Credentials remain local. The Light state directory at `~/.local/state/dev-profile/light` shares local sign-in files by reference. The Mac and VPS do not copy plans or keys between hosts.

Run `./sync-hive --preview` to review the 15 runtime files. From the M5, `./sync-hive` checks hostguard, transfers that list via Rex, compares SHA-256 digests and removes its transfer session. It needs jq on the Mac and the configured `hive` host.

Hive runs a small copy under `~/.local/share/dev-profile`. Its own `bin` is put on PATH for Deep. Only the runtime, orientation, skill and map belong there. Keep changes in the Mac dotfiles repository. The runtime needs Bun, Rex, Node, flock and the selected agents on the VPS. No daemon or scheduled job is needed.
