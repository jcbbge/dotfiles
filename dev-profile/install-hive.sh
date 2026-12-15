#!/bin/bash
set -euo pipefail
umask 077
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
cd "$1"
mode=$2
digest=$3
shift 3
test "$(sha256sum profile.tar.gz | cut -d" " -f1)" = "$digest"
mkdir bundle
tar -xzf profile.tar.gz -C bundle
dest=$HOME/.local/share/dev-profile
[[ $mode = live ]] || dest=$dest-$mode
test ! -L "$dest"
if [[ $mode != live && -e $dest && ! -f $dest/.profile-owned ]]; then exit 1; fi
mkdir -p "$dest"
touch "$dest/.profile-owned"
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
  ./bin/buildplan list >/dev/null
  if [[ $mode = live ]]; then
    for cli in dev-profile buildplan F D; do
      target=$PWD/bin/$cli
      case $cli in F|D) target=$PWD/bin/session ;; esac
      link=$HOME/.local/bin/$cli
      if [[ ! -e $link && ! -L $link ]]; then ln -s "$target" "$link"; fi
      test "$(readlink -f "$link")" = "$target"
    done
  fi
fi
