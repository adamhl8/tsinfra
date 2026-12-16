#!/bin/sh
# Stands in for macOS's pmset, with each power source's setting lines in a file under $PMSET_STATE.
set -eu

if [ "$1" = "-g" ]; then
  for source in battery ac; do
    [ -f "$PMSET_STATE/$source" ] || continue
    if [ "$source" = ac ]; then echo "AC Power:"; else echo "Battery Power:"; fi
    cat "$PMSET_STATE/$source"
  done
  exit 0
fi

case "$1" in
  -c) file="$PMSET_STATE/ac" ;;
  -b) file="$PMSET_STATE/battery" ;;
  *) exit 1 ;;
esac
shift

while [ "$#" -ge 2 ]; do
  grep -v "^ $1 " "$file" > "$file.tmp" || true
  printf ' %-20s %s\n' "$1" "$2" >> "$file.tmp"
  mv "$file.tmp" "$file"
  shift 2
done
