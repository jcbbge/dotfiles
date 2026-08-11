#!/bin/bash
# herdr headless server launchd guard.
#
# Safe-start contract (see com.herdr.server.plist):
#   - If a herdr server is already answering, do nothing and exit 0. This makes
#     a second login, a manual `launchctl kickstart`, or a re-load a no-op and
#     guarantees we never spawn a competing instance against the live fleet.
#   - Otherwise exec the real headless server in the foreground so launchd can
#     track the process lifecycle.
#
# The plist uses RunAtLoad=true, KeepAlive=false: the server comes up at login,
# but an intentional `herdr server stop` by the operator is NOT fought by
# launchd. Restart after an intentional stop is a deliberate manual/next-login
# action, never an automatic respawn loop.
set -euo pipefail

HERDR_BIN="${HERDR_BIN_PATH:-$HOME/.local/bin/herdr}"

if [ ! -x "$HERDR_BIN" ]; then
  echo "herdr-server-launchd: real binary not found or not executable at $HERDR_BIN" >&2
  exit 78 # EX_CONFIG
fi

# Liveness probe: `status server` prints "status: running" when the socket answers.
# Capture first (avoids SIGPIPE from `grep -q` closing the pipe early, which
# under `set -o pipefail` would otherwise make the probe misfire).
status_out="$("$HERDR_BIN" status server 2>/dev/null || true)"
if printf '%s\n' "$status_out" | grep -q '^status: running'; then
  echo "herdr-server-launchd: server already running; guard exiting 0 (no second instance)."
  exit 0
fi

echo "herdr-server-launchd: no live server detected; starting headless server."
exec "$HERDR_BIN" server
