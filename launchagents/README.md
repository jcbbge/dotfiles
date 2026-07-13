# LaunchAgents

macOS `launchd` service definitions for the always-on local stack.

Live plists in `~/Library/LaunchAgents/` are **symlinks** into this directory,
so editing the file here IS editing the loaded service. Never let them drift
into standalone copies again — if you add a new service, put the plist here and
symlink it into `~/Library/LaunchAgents/`.

Plists reference absolute paths and the current username; do not blindly copy
between machines.

## Services (tracked here + symlinked live)

| Plist | Service | Port | Status | Reference |
|-------|---------|------|--------|-----------|
| `com.surrealdb.server.plist` | SurrealDB (memory substrate) | 6000 | KeepAlive | [SURREALDB.md](./SURREALDB.md) |
| `com.surrealdb.backup.plist` | SurrealDB scheduled backup | — | scheduled | [SURREALDB.md](./SURREALDB.md) |
| `com.alembic.dream-daemon.plist` | Alembic dream/synthesis daemon | — | KeepAlive | `~/alembic` |
| `com.kotadb.server.plist` | KotaDB code intelligence (HTTP MCP) | 7001 | KeepAlive | — |
| `com.localllm.server.plist` | mlx-omni-server (OpenAI-compatible LLM) | 10240 | KeepAlive | [LOCALLLM.md](./LOCALLLM.md) |
| `com.ollama.server.plist` | Ollama | 11434 | on-demand | — |

### Belvedere (project-specific — do NOT use from other projects)
| Plist | Service | Port | Reference |
|-------|---------|------|-----------|
| `com.belvedere.llm-server.plist` | MLX inference server | 8800 | [BELVEDERE.md](./BELVEDERE.md) |
| `com.belvedere.tts-server.plist` | Kokoro TTS | 7200 | [BELVEDERE.md](./BELVEDERE.md) |

## Adding / updating a service

1. Create or edit the plist **in this directory**.
2. Symlink it live (first time only):
   ```bash
   ln -s ~/dotfiles/launchagents/<name>.plist ~/Library/LaunchAgents/<name>.plist
   ```
3. Validate syntax:
   ```bash
   plutil -lint ~/Library/LaunchAgents/<name>.plist
   ```
4. Load / reload:
   ```bash
   launchctl load ~/Library/LaunchAgents/<name>.plist         # first load
   launchctl kickstart -k gui/$(id -u)/<label>                # reload after edit
   ```
5. Verify:
   ```bash
   launchctl list | grep -iE 'surreal|alembic|kotadb|localllm|belvedere|ollama'
   ```
