#!/bin/sh
# Stands in for Homebrew, with what's installed in $BREW_STATE/installed, as `brew bundle dump` prints it.
# Logs each call's arguments to calls.log, and the variables that turn off what brew does by itself to env.log.
# Keeps each Brewfile brew bundle reads, and the brew bundle variables of the install.
# Prints outdated.json and info.json for `brew outdated` and `brew info`, or nothing outdated or installed without them.
# `brew cleanup` frees the size in freed, like `339.8MB`, or nothing without it.
# What `brew autoremove` and `brew cleanup` print is from Homebrew 7.0.22.
set -eu

state="$BREW_STATE"
echo "$*" >>"$state/calls.log"
echo "AUTO_UPDATE=${HOMEBREW_NO_AUTO_UPDATE-unset} INSTALL_CLEANUP=${HOMEBREW_NO_INSTALL_CLEANUP-unset}" >>"$state/env.log"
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
  "autoremove ")
    if [ -s "$state/orphans" ]; then
      echo "==> Autoremoving $(wc -l <"$state/orphans" | tr -d ' ') unneeded formulae:"
      cat "$state/orphans"
      while read -r name; do
        echo "Uninstalling /opt/homebrew/Cellar/$name/2.0... (5 files, 318.7KB)"
        echo "$name 1.0 is still installed."
        echo "To remove all versions, run:"
        echo "  brew uninstall --force $name"
      done <"$state/orphans"
      echo "Software built outside Homebrew may have used these formulae."
      # shellcheck disable=SC2016 # brew prints the backticks
      echo 'To restore one, run `brew install <formula>`.'
      # shellcheck disable=SC2016 # brew prints the backticks
      echo 'Hide these hints with `HOMEBREW_NO_ENV_HINTS=1` (see `man brew`).'
    fi
    : >"$state/orphans"
    ;;
  "cleanup "*)
    if [ -f "$state/freed" ]; then echo "Removing: /opt/homebrew/Cellar/git/2.51.0... (1,700 files, 60MB)"; fi
    echo "Pruned 3 symbolic links from /opt/homebrew"
    if [ -f "$state/freed" ]; then
      echo "==> This operation has freed approximately $(cat "$state/freed") of disk space."
      rm "$state/freed"
    fi
    ;;
  "ruby -e")
    if [ -f "$state/skip-lists.json" ]; then cat "$state/skip-lists.json"; else echo '{"tap":[],"brew":[],"cask":[],"mas":[]}'; fi
    ;;
  "outdated --json=v2")
    if [ -f "$state/outdated.json" ]; then cat "$state/outdated.json"; else echo '{"formulae":[],"casks":[]}'; fi
    ;;
  "info --json=v2")
    if [ -f "$state/info.json" ]; then cat "$state/info.json"; else echo '{"formulae":[],"casks":[]}'; fi
    ;;
  # Upgrade to info-after-upgrade.json, so nothing is outdated after, and leave the orphans in orphans-after-upgrade.
  "upgrade "*)
    if [ -f "$state/info-after-upgrade.json" ]; then mv "$state/info-after-upgrade.json" "$state/info.json"; fi
    if [ -f "$state/orphans-after-upgrade" ]; then mv "$state/orphans-after-upgrade" "$state/orphans"; fi
    rm -f "$state/outdated.json"
    ;;
  "update --force" | "tab "*) ;;
  *)
    echo "fake brew: unknown command '$*'" >&2
    exit 1
    ;;
esac
