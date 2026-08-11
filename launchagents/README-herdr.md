# com.herdr.server launchd agent

Brings the herdr headless server up at login without ever fighting the live fleet.

## Files
- `com.herdr.server.plist` — canonical LaunchAgent (this repo). Deployed copy lives at
  `~/Library/LaunchAgents/com.herdr.server.plist` (identical).
- `herdr-server-launchd.sh` — safe-start guard invoked by the plist. Absolute path is
  referenced by both plist copies, so it is version-controlled here in one place.

## Label
`com.herdr.server`

## Behavior
- `RunAtLoad = true`: starts at login / on load.
- `KeepAlive = false`: launchd does NOT respawn the server.
- The guard probes `herdr status server`. If a server is already answering, it exits 0
  (no-op) so a second login, a re-load, or a manual `launchctl kickstart` never spawns a
  competing instance. Otherwise it `exec`s the real binary: `/Users/jrg/.local/bin/herdr server`.

## KeepAlive tradeoff (deliberate)
`KeepAlive` is false, not true. Rationale: the operator sometimes stops the server
intentionally (`herdr server stop`). With `KeepAlive = true`, launchd would immediately
respawn it, fighting that intent. We prioritize honoring an intentional stop over
auto-restart-on-crash. Recovery after an intentional stop is a deliberate action:
next login, or `launchctl kickstart -k gui/$(id -u)/com.herdr.server`. The guard's
liveness check means even KeepAlive-driven respawns (if ever enabled) would be safe.

## Activation
Not live-loaded during delivery: a server was already running, so per the brief's
safety-first default we did not `launchctl bootstrap` against the live instance. It will
load automatically on next login. The guard makes manual activation safe at any time
(it exits 0 when a server already answers):

```
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.herdr.server.plist
```

Status / stop the launchd job (does not stop a manually-run server):

```
launchctl print gui/$(id -u)/com.herdr.server
launchctl bootout gui/$(id -u)/com.herdr.server
```

Logs: `~/Library/Logs/herdr-server.out.log`, `~/Library/Logs/herdr-server.err.log`.
