# Josh’s dotfiles

Start with the [dev profile](dev-profile/README.md). It maps the Mac and VPS, daily tools and where each setting lives.

| Type in Rex | Opens |
| --- | --- |
| `L` | Light on M5 with a stock agent and shell. Tools can run without approval. |
| `F` | Focused on the Hive VPS with a shared plan. |
| `D` | Deep on Hive, pinned to one plan. |
| `F --local` or `D --local` | Run on M5 with the same plan. |
| `F --offline` | Work on M5 with a local file plan. |

Use **Continue a session** in Rex to return on either computer. Codex is the default. Add `claude` or `pi` to choose another agent. Try `F pi "Catalog" --dry-run` to check a launch. The [agent orientation](dev-profile/HERE.md) and [optional plan skill](dev-profile/skills/build-plan/SKILL.md) live alongside the launcher. Use `dev-profile here` for your current location and next step.

## Set up the everyday profile

From this checkout run `./dev-profile/install --preview`. The [profile setup notes](dev-profile/README.md#install-and-maintain) cover installation, backups and the Hive runtime. The profile works independently of the machine installers. It leaves existing agent settings and global skills in place.

## Other machine setup

These are separate entry points for a Mac. Review them before running, especially on an existing workstation.

- `./install` calls [dotter/install](dotter/install) for [taxonomy/core](taxonomy/core) and [state.json](state.json).
- [install.sh](install.sh) is the broader macOS bootstrap. It covers Homebrew, npm, Cargo, shell and Git configuration. Review [Brewfile](Brewfile), [npm/globals.sh](npm/globals.sh), [cargo/install.sh](cargo/install.sh), [shell](shell/) and [git](git/).
- Check [GUI apps](apps/README.md), [LaunchAgents](launchagents/README.md) and [scripts](scripts/) separately. Fill template placeholders locally. Restore private SSH, cloud and other credentials outside Git.

[Shared agent capabilities](harnesses/README.md) come from Agent Core through Executor. The profile adds its short plan context only to Focused and Deep sessions.
