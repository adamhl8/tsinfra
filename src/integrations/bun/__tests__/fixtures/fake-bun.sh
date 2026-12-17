#!/bin/sh
# Stands in for Bun's global packages, with what's installed in $BUN_STATE/installed, one `name@version` per line.
# `bun info` and `bun add` take each spec's newest version from registry, one `spec version` per line.
# `bun update` moves each package to its version in updates, one `name version` per line.
# Logs each call's arguments to calls.log.
set -eu

state="$BUN_STATE"
echo "$*" >>"$state/calls.log"
touch "$state/installed" "$state/registry" "$state/updates"

to_name() {
  case "$1" in
    ?*@*) echo "${1%@*}" ;;
    *) echo "$1" ;;
  esac
}

lookup() { awk -v key="$1" '$1 == key { print $2 }' "$2"; }

uninstall() {
  awk -v prefix="$1@" 'index($0, prefix) != 1' "$state/installed" >"$state/installed.tmp"
  mv "$state/installed.tmp" "$state/installed"
}

install() {
  uninstall "$1"
  echo "$1@$2" >>"$state/installed"
}

case "$1 ${2-}" in
  "info "*) lookup "$2" "$state/registry" ;;
  "pm ls")
    echo "/home/alice/.bun/install/global node_modules ($(wc -l <"$state/installed" | tr -d ' ') installed)"
    sed 's/^/├── /' "$state/installed"
    ;;
  "add -g")
    shift 2
    for spec in "$@"; do
      name=$(to_name "$spec")
      # Leave an installed package alone for a spec with a range, the way `bun add` does when the version matches it.
      if [ "$name" != "$spec" ] && grep -q "^$name@" "$state/installed"; then continue; fi
      install "$name" "$(lookup "$spec" "$state/registry")"
    done
    ;;
  "remove -g")
    shift 2
    for name in "$@"; do uninstall "$name"; done
    ;;
  "update -g")
    while read -r name version; do
      if grep -q "^$name@" "$state/installed"; then install "$name" "$version"; fi
    done <"$state/updates"
    ;;
  *)
    echo "fake bun: unknown command '$*'" >&2
    exit 1
    ;;
esac
