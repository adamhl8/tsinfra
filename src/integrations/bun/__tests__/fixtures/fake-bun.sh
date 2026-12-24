#!/bin/sh
# Stands in for Bun's global packages, with what's installed in $BUN_STATE/installed, one `name@version` per line.
# Keeps the packages' own dependencies in dependencies, in the same form, and `bun pm ls -g` doesn't list them.
# `bun info`, `bun add`, and `bun update` with specs take each spec's newest version from registry, one `spec version`
# per line. `bun update` alone moves each package and dependency to its version in updates, one `name version` per line.
# Logs each call's arguments to calls.log.
set -eu

state="$BUN_STATE"
echo "$*" >>"$state/calls.log"
touch "$state/installed" "$state/dependencies" "$state/registry" "$state/updates" "$state/tagged"

to_name() {
  case "$1" in
    ?*@*) echo "${1%@*}" ;;
    *) echo "$1" ;;
  esac
}

# Returns the kind of version a spec asks for: a tag, like `beta`, a range, like `11`, or none for a bare name.
to_spec_kind() {
  case "${1#"$(to_name "$1")"}" in
    "") echo none ;;
    @[a-z]*) echo tag ;;
    *) echo range ;;
  esac
}

lookup() { awk -v key="$1" '$1 == key { print $2 }' "$2"; }

get_version() { awk -v prefix="$1@" 'index($0, prefix) == 1 { print substr($0, length(prefix) + 1) }' "$2"; }

remove_line() {
  awk -v prefix="$1@" 'index($0, prefix) != 1' "$2" >"$2.tmp"
  mv "$2.tmp" "$2"
}

set_version() {
  remove_line "$1" "$3"
  echo "$1@$2" >>"$3"
}

untag() {
  awk -v name="$1" '$0 != name' "$state/tagged" >"$state/tagged.tmp"
  mv "$state/tagged.tmp" "$state/tagged"
}

# Moves a package that's in the file to a version, and prints the line `bun update` prints for one that moved.
move() {
  current=$(get_version "$1" "$3")
  if [ -z "$current" ] || [ "$current" = "$2" ]; then return; fi
  set_version "$1" "$2" "$3"
  echo "^ $1 $current -> $2"
  moved=$((moved + 1))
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
      # Save a range even for a tag, the way `bun add` does, so `bun update` alone moves the package off the tag.
      untag "$name"
      # Leave an installed package alone for a spec with a range, the way `bun add` does when the version matches it.
      if [ "$(to_spec_kind "$spec")" = range ] && [ -n "$(get_version "$name" "$state/installed")" ]; then continue; fi
      set_version "$name" "$(lookup "$spec" "$state/registry")" "$state/installed"
    done
    ;;
  "remove -g")
    shift 2
    for name in "$@"; do remove_line "$name" "$state/installed"; done
    ;;
  "update -g")
    shift 2
    moved=0
    printf 'bun update v1.4.5 (826ef2a6f)\n\n'
    # Save each spec's tag, the way `bun update` does, so `bun update` alone keeps the package on it.
    for spec in "$@"; do
      name=$(to_name "$spec")
      if [ "$(to_spec_kind "$spec")" = tag ]; then echo "$name" >>"$state/tagged"; fi
      move "$name" "$(lookup "$spec" "$state/registry")" "$state/installed"
    done
    if [ "$#" -eq 0 ]; then
      while read -r name version; do
        if grep -qxF "$name" "$state/tagged"; then continue; fi
        move "$name" "$version" "$state/installed"
        move "$name" "$version" "$state/dependencies"
      done <"$state/updates"
    fi
    if [ "$moved" -eq 0 ]; then
      echo "Checked 46 installs across 39 packages (no changes) [140.00ms]"
    else
      printf '\n%s packages installed [132.00ms]\n' "$moved"
    fi
    ;;
  *)
    echo "fake bun: unknown command '$*'" >&2
    exit 1
    ;;
esac
