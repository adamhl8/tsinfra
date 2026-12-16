#!/bin/sh
# Stands in for Homebrew, with what's installed in $BREW_STATE/installed, as `brew bundle dump` prints it.
# Logs each call's arguments to calls.log, and its HOMEBREW_NO_AUTO_UPDATE to auto-update.log.
# Keeps each Brewfile brew bundle reads, and the brew bundle variables of the install.
# Prints outdated.json and info.json for `brew outdated` and `brew info`, or nothing outdated or installed without them.
set -eu

state="$BREW_STATE"
echo "$*" >>"$state/calls.log"
echo "${HOMEBREW_NO_AUTO_UPDATE-unset}" >>"$state/auto-update.log"
touch "$state/installed" "$state/orphans"

case "$1 ${2-}" in
  "bundle dump") cat "$state/installed" ;;
  "bundle install")
    echo "HOMEBREW_BUNDLE_NO_UPGRADE=${HOMEBREW_BUNDLE_NO_UPGRADE-unset}" >"$state/install.env"
    # Run sudo the way a cask's installer does, in a process that doesn't see tsinfra's `sudo` function.
    if [ -n "${SUDO_ASKPASS-}" ]; then sh -c 'sudo -k id -u' >"$state/install-sudo-uid"; fi
    tee "$state/install.brewfile" | cat "$state/installed" - | sort -u >"$state/installed.tmp"
    mv "$state/installed.tmp" "$state/installed"
    ;;
  "bundle cleanup")
    tee "$state/cleanup.brewfile" | grep -Fx -f - "$state/installed" >"$state/installed.tmp" || true
    mv "$state/installed.tmp" "$state/installed"
    : >"$state/orphans"
    ;;
  "autoremove --dry-run")
    if [ -s "$state/orphans" ]; then
      echo "==> Would autoremove $(wc -l <"$state/orphans" | tr -d ' ') unneeded formulae:"
      cat "$state/orphans"
    fi
    ;;
  "autoremove ") : >"$state/orphans" ;;
  "ruby -e")
    if [ -f "$state/skip-lists.json" ]; then cat "$state/skip-lists.json"; else echo '{"tap":[],"brew":[],"cask":[],"mas":[]}'; fi
    ;;
  "outdated --json=v2")
    if [ -f "$state/outdated.json" ]; then cat "$state/outdated.json"; else echo '{"formulae":[],"casks":[]}'; fi
    ;;
  "info --json=v2")
    if [ -f "$state/info.json" ]; then cat "$state/info.json"; else echo '{"formulae":[],"casks":[]}'; fi
    ;;
  # Upgrade to info-after-upgrade.json, so nothing is outdated after.
  "upgrade "*)
    if [ -f "$state/info-after-upgrade.json" ]; then mv "$state/info-after-upgrade.json" "$state/info.json"; fi
    rm -f "$state/outdated.json"
    ;;
  "update --force" | "tab "* | "cleanup "*) ;;
  *)
    echo "fake brew: unknown command '$*'" >&2
    exit 1
    ;;
esac
