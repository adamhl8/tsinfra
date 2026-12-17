#!/bin/sh
# Stands in for systemd's hostnamectl, with each name in a file under $HOSTNAMECTL_STATE, like `--static hostname [name]`.
set -eu

file="$HOSTNAMECTL_STATE/${1#--}"

if [ "$#" -eq 2 ]; then
  cat "$file" 2>/dev/null || echo
  exit 0
fi

printf '%s\n' "$3" >"$file"
