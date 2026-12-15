#!/bin/bash
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
cd "$1"
mode=$2
digest=$3
shift 3
test "$(sha256sum profile.tar.gz | cut -d" " -f1)" = "$digest"
work=$PWD
mkdir bundle
tar -xzf profile.tar.gz -C bundle
dest=$HOME/.local/share/dev-profile
[[ $mode = live ]] || dest=$dest-$mode
test ! -L "$dest"
if [[ $mode != live && -e $dest && ! -f $dest/.profile-owned ]]; then exit 1; fi
mkdir -p "$dest"
touch "$dest/.profile-owned"
check_rex() {
  rex --autostart=false config check --json "$1" | jq -e '
    (.diagnostics | length)==0 and
    (["l","f","d","f_local","d_local","work_resume","buildplan"] - [.actions[].name] | length)==0
  ' >/dev/null
}
if [[ $mode != server ]]; then
  init=$HOME/.config/rex/init.lua
  test -f "$init" && test ! -L "$init" || exit 1
  cp -p "$init" init.original
  sed -e '/^-- profile-revision /d' -e '\|^dofile(os.getenv("HOME") .. "/.local/share/dev-profile/integrations/buildplan.lua")$|d' init.original > base.lua
  cp base.lua preview.lua
  printf '\ndofile("%s/bundle/integrations/buildplan.lua")\n' "$PWD" >>preview.lua
  check_rex "$PWD/preview.lua"
  if [[ $mode = live ]]; then
    for cli in dev-profile buildplan F D L orch; do
      target=$dest/bin/$cli
      case $cli in F|D|L) target=$dest/bin/session ;; esac
      link=$HOME/.local/bin/$cli
      if [[ -e $link || -L $link ]]; then test "$(readlink -f "$link")" = "$target"; fi
    done
  fi
fi
if [[ $mode = server ]]; then
  dir=$HOME/.config/dev-profile
  mkdir -p "$dir"
  test ! -L "$dir/sessions.key"
  if [[ ! -f $dir/sessions.key ]]; then install -m 600 sessions.key "$dir/sessions.key"; fi
  cmp -s "$dir/sessions.key" sessions.key
fi
if [[ ! -d $dest/node_modules/rivetkit ]] || ! cmp -s bundle/package-lock.json "$dest/package-lock.json"; then
  (cd bundle; npm ci --prefer-offline --ignore-scripts --no-fund --no-audit --loglevel=error)
  if [[ -d $dest/node_modules ]]; then mv "$dest/node_modules" old-dependencies; fi
  mv bundle/node_modules "$dest/"
fi
cp -a bundle/. "$dest/"
for f in "$@"; do cmp -s "bundle/$f" "$dest/$f"; done
cd "$dest"
if [[ $mode = server ]]; then
  node --input-type=module -e 'await import("./shared/actor.ts")'
  unit=dev-profile-sessions.service
  file=$HOME/.config/systemd/user/$unit
  mkdir -p "$HOME/.config/systemd/user"
  if [[ -e $file ]] && ! grep -q 'Description=Rivet session plans for the operator' "$file"; then exit 1; fi
  install -m 600 "shared/$unit" "$file"
  systemctl --user daemon-reload
  systemctl --user enable "$unit"
  systemctl --user restart "$unit"
  systemctl --user is-active --quiet "$unit"
else
  ./bin/buildplan --local list >/dev/null
  # Rex palette actions inherit the user service PATH rather than a login shell.
  env PATH=/usr/bin:/bin "$HOME/.bun/bin/bun" -e 'import {rex} from "./buildplan/rex.ts";if(!Array.isArray(rex("ls","--json").sessions))process.exit(1)'
  bun integrations/launch.ts F --dry-run | jq -e '.host=="hive" and .storage=="Hive"' >/dev/null
  if [[ $mode = live ]]; then
    for cli in dev-profile buildplan F D L orch; do
      target=$PWD/bin/$cli
      case $cli in F|D|L) target=$PWD/bin/session ;; esac
      link=$HOME/.local/bin/$cli
      if [[ ! -e $link && ! -L $link ]]; then ln -s "$target" "$link"; fi
      test "$(readlink -f "$link")" = "$target"
    done
    cat "$work/base.lua" > "$work/live.lua"
    printf '%s\n' "-- profile-revision $(sha256sum integrations/buildplan.lua | cut -d' ' -f1)" \
      'dofile(os.getenv("HOME") .. "/.local/share/dev-profile/integrations/buildplan.lua")' >> "$work/live.lua"
    check_rex "$work/live.lua"
    cmp -s "$init" "$work/init.original"
    if ! cmp -s "$init" "$work/live.lua"; then
      backup=$HOME/.local/state/dev-profile/backups/$(date +%Y%m%d-%H%M%S)-$$
      mkdir -p "$backup"
      cp -p "$init" "$backup/init.lua"
      chmod --reference="$init" "$work/live.lua"
      mv "$work/live.lua" "$init"
      if ! rex --autostart=false config reload --json >/dev/null; then
        cp -p "$backup/init.lua" "$init"
        rex --autostart=false config reload --json >/dev/null
        exit 1
      fi
    fi
    check_rex "$init"
  fi
fi
