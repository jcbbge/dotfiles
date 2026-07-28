#!/usr/bin/env bash
set -euo pipefail

# dotfiles/install.sh
# Assumptions:
# - Running on macOS
# - Repo is checked out at ~/dotfiles (or install.sh is run from within repo)
# - You have sudo access on this machine

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log() {
  printf "\n\033[1;34m==> %s\033[0m\n" "$1"
}

warn() {
  printf "\033[1;33m[warn]\033[0m %s\n" "$1"
}

backup_if_exists() {
  local target="$1"
  if [ -e "$target" ] || [ -L "$target" ]; then
    local backup="${target}.backup.$(date +%Y%m%d%H%M%S)"
    mv "$target" "$backup"
    warn "Backed up $target -> $backup"
  fi
}

link_file() {
  local source="$1"
  local target="$2"
  mkdir -p "$(dirname "$target")"
  backup_if_exists "$target"
  ln -s "$source" "$target"
  echo "Linked $target -> $source"
}

# copy_if_missing — the ONLY way this installer moves harness config into a
# live home directory (2026-07-27, non-negotiable). A plain cp here is what
# kept clobbering live fixes with the stale template: pi extensions were wiped
# repeatedly, and a blind re-run would have stomped ~/.claude/settings.json and
# CLAUDE.md too. Doctrine (same as circadian's installer): NEVER clobber what
# exists — fill in what is missing, and WARN loudly on drift so divergence is
# a visible fact instead of a silent overwrite. To intentionally update a live
# file from the template, delete the live file first (or reconcile by hand) —
# destruction must be a deliberate act, never a side effect of installing.
copy_if_missing() {
  local source="$1"
  local target="$2"
  mkdir -p "$(dirname "$target")"
  if [ ! -e "$target" ] && [ ! -L "$target" ]; then
    cp "$source" "$target"
    echo "Installed $target"
  elif ! diff -q "$source" "$target" >/dev/null 2>&1; then
    warn "DRIFT: $target differs from template $source — left untouched (reconcile by hand)"
  fi
}

# copy_dir_if_missing — per-file copy_if_missing over a glob of files.
copy_dir_if_missing() {
  local source_glob="$1"
  local target_dir="$2"
  mkdir -p "$target_dir"
  local f
  for f in $source_glob; do
    [ -e "$f" ] || continue
    copy_if_missing "$f" "$target_dir/$(basename "$f")"
  done
}

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This installer supports macOS only."
  exit 1
fi

log "Installing Xcode Command Line Tools (if needed)"
if ! xcode-select -p >/dev/null 2>&1; then
  xcode-select --install || true
  warn "Xcode CLT installation triggered. Re-run this script once installation completes."
fi

log "Installing Homebrew (if needed)"
if ! command -v brew >/dev/null 2>&1; then
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi

# Ensure brew in PATH for this script execution
if [[ -x /opt/homebrew/bin/brew ]]; then
  eval "$(/opt/homebrew/bin/brew shellenv)"
elif [[ -x /usr/local/bin/brew ]]; then
  eval "$(/usr/local/bin/brew shellenv)"
fi

log "Installing Homebrew formulas and casks from Brewfile"
brew bundle --file "$ROOT_DIR/Brewfile"

log "Installing npm global packages"
bash "$ROOT_DIR/npm/globals.sh"

log "Installing cargo packages"
if command -v cargo >/dev/null 2>&1; then
  bash "$ROOT_DIR/cargo/install.sh"
else
  warn "cargo not found; skipping cargo installs (install Rust first)."
fi

log "Copying shell config (one-time, editable locally)"
cp "$ROOT_DIR/shell/.zshrc" "$HOME/.zshrc"
cp "$ROOT_DIR/shell/.zprofile" "$HOME/.zprofile"

log "Copying git config (one-time, editable locally)"
cp "$ROOT_DIR/git/.gitconfig" "$HOME/.gitconfig"
cp "$ROOT_DIR/git/.gitignore_global" "$HOME/.gitignore_global"

log "Installing harness configs"
# Claude Desktop
mkdir -p "$HOME/Library/Application Support/Claude"
copy_if_missing "$ROOT_DIR/harnesses/claude-desktop/claude_desktop_config.json" "$HOME/Library/Application Support/Claude/claude_desktop_config.json"

# Claude Code — live settings.json/CLAUDE.md are edited by the harness and by
# working sessions; the template is a NEW-MACHINE seed, never an overwrite.
mkdir -p "$HOME/.claude/hooks"
copy_if_missing "$ROOT_DIR/harnesses/claude-code/settings.json" "$HOME/.claude/settings.json"
copy_if_missing "$ROOT_DIR/harnesses/claude-code/CLAUDE.md" "$HOME/.claude/CLAUDE.md"
copy_dir_if_missing "$ROOT_DIR/harnesses/claude-code/hooks/*.sh" "$HOME/.claude/hooks"
chmod +x "$HOME/.claude/hooks/"*.sh 2>/dev/null || true

# OpenCode
copy_if_missing "$ROOT_DIR/harnesses/opencode/opencode.json" "$HOME/.config/opencode/opencode.json"
copy_dir_if_missing "$ROOT_DIR/harnesses/opencode/plugins/*.ts" "$HOME/.config/opencode/plugins"

# pi — the original victim: live extensions were wiped by the old blind cp.
copy_if_missing "$ROOT_DIR/harnesses/pi/settings.json" "$HOME/.pi/agent/settings.json"
copy_dir_if_missing "$ROOT_DIR/harnesses/pi/extensions/*.ts" "$HOME/.pi/agent/extensions"
# perplexity extension: SYMLINK (not cp) so the dotfiles copy is the single
# source of truth. A plain cp here is what kept clobbering live fixes with the
# stale template — link_file backs up any existing copy, then links.
link_file "$ROOT_DIR/harnesses/pi/extensions/perplexity" "$HOME/.pi/agent/extensions/perplexity"

log "Linking AI stack scripts"
chmod +x "$ROOT_DIR/scripts/dev" "$ROOT_DIR/scripts/stt.sh" 2>/dev/null || true
link_file "$ROOT_DIR/scripts/dev" "$HOME/.local/bin/dev"
link_file "$ROOT_DIR/scripts/stt.sh" "$HOME/.local/bin/stt"

log "Installing LaunchAgents"
mkdir -p "$HOME/Library/LaunchAgents"
for plist in "$ROOT_DIR"/launchagents/*.plist; do
  [ -e "$plist" ] || continue
  cp "$plist" "$HOME/Library/LaunchAgents/"
  launchctl load -w "$HOME/Library/LaunchAgents/$(basename "$plist")" 2>/dev/null || true
done

log "Done"
cat <<'EOF'
Next manual steps:
1) Fill placeholders in:
   - shell/.zshrc
   - git/.gitconfig
   - harnesses/claude-desktop/claude_desktop_config.json
2) Copy private material manually (never commit):
   - ~/.ssh
   - ~/.aws

3) Install non-brew binaries:
   - rtk (manual binary install to ~/.local/bin)
   - opencode custom installer (~/.opencode/bin)
4) Review launch agents in launchagents/README.md
5) Install GUI apps from apps/README.md

EOF
