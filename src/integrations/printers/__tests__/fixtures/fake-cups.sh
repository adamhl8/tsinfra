#!/bin/sh
# Stands in for CUPS' `lpstat`, `lpadmin`, and `lpoptions`, and macOS's `defaults` and `ipp2ppd`,
# with the tool's name first.
# Keeps each printer in a folder under $CUPS_STATE/printers, with its `uri` and `description` in files,
# and a copy of the driver file `lpadmin -P` took as `ppd`, the way CUPS copies it to /etc/cups/ppd.
# Keeps the server's default in `default`, this user's `lpoptions` default in `user-default`,
# and macOS's `UseLastPrinter` in `use-last-printer`.
# A URI listed in `unreachable` fails `lpadmin -m everywhere`, and leaves a raw queue, the way CUPS 2.4 does.
# It fails `ipp2ppd` too, with the words macOS's `ipp2ppd` prints for a `dnssd://` URI it can't find.
# Logs each call to calls.log, with `sudo` first when the fake `sudo` ran it.
set -eu

state="$CUPS_STATE"
tool="$1"
shift
mkdir -p "$state/printers"
echo "${FAKE_SUDO:+sudo }$tool $*" >>"$state/calls.log"

has_printers() { [ -n "$(ls "$state/printers")" ]; }

lpstat() {
  case "$*" in
    -v)
      if ! has_printers; then
        echo "lpstat: No destinations added." >&2
        exit 1
      fi
      for dir in "$state/printers"/*; do echo "device for ${dir##*/}: $(cat "$dir/uri")"; done
      ;;
    "-l -p")
      for dir in "$state/printers"/*; do
        printf 'printer %s is idle.  enabled since Mon Jan  1 00:00:00 2024\n' "${dir##*/}"
        printf '\tForm mounted:\n\tDescription: %s\n\tLocation: \n' "$(cat "$dir/description")"
      done
      ;;
    -d)
      for file in user-default default; do
        if [ -f "$state/$file" ] && [ -d "$state/printers/$(cat "$state/$file")" ]; then
          echo "system default destination: $(cat "$state/$file")"
          return
        fi
      done
      echo "no system default destination"
      ;;
    *)
      echo "fake lpstat: unknown arguments '$*'" >&2
      exit 1
      ;;
  esac
}

lpadmin() {
  case "$1" in
    -x)
      if [ ! -d "$state/printers/$2" ]; then
        echo "lpadmin: The printer or class does not exist." >&2
        exit 1
      fi
      rm -r "$state/printers/$2"
      ;;
    -d) echo "$2" >"$state/default" ;;
    -p)
      dir="$state/printers/$2"
      shift 2
      model=""
      ppd=""
      uri=""
      description=""
      while [ "$#" -gt 0 ]; do
        case "$1" in
          -E) shift ;;
          -v) uri="$2" && shift 2 ;;
          -m) model="$2" && shift 2 ;;
          -P) ppd="$2" && shift 2 ;;
          -D) description="$2" && shift 2 ;;
          -o) shift 2 ;;
          *)
            echo "fake lpadmin: unknown option '$1'" >&2
            exit 1
            ;;
        esac
      done
      if [ -z "$model" ] && [ -z "$ppd" ] && [ ! -d "$dir" ]; then
        echo "fake lpadmin: no model or PPD for a new printer" >&2
        exit 1
      fi
      if [ -n "$ppd" ] && [ ! -s "$ppd" ]; then
        echo "fake lpadmin: no driver in '$ppd'" >&2
        exit 1
      fi
      mkdir -p "$dir"
      [ -n "$ppd" ] && cp "$ppd" "$dir/ppd"
      [ -n "$uri" ] && echo "$uri" >"$dir/uri"
      [ -n "$description" ] && printf '%s\n' "$description" >"$dir/description"
      if [ -n "$model" ] && grep -qxF "$uri" "$state/unreachable" 2>/dev/null; then
        echo "lpadmin: Unable to connect to \"$uri\": Host is down" >&2
        exit 1
      fi
      ;;
    *)
      echo "fake lpadmin: unknown option '$1'" >&2
      exit 1
      ;;
  esac
}

lpoptions() {
  if [ "$1" != -d ]; then
    echo "fake lpoptions: unknown option '$1'" >&2
    exit 1
  fi
  echo "$2" >"$state/user-default"
  echo "copies=1 device-uri=$(cat "$state/printers/$2/uri")"
}

defaults() {
  case "$1 $2 $3" in
    "read org.cups.PrintingPrefs UseLastPrinter")
      if [ ! -f "$state/use-last-printer" ]; then
        echo "The domain/default pair of (org.cups.PrintingPrefs, UseLastPrinter) does not exist" >&2
        exit 1
      fi
      cat "$state/use-last-printer"
      ;;
    "write org.cups.PrintingPrefs UseLastPrinter")
      [ "$5" = true ] && echo 1 >"$state/use-last-printer" || echo 0 >"$state/use-last-printer"
      ;;
    *)
      echo "fake defaults: unknown arguments '$*'" >&2
      exit 1
      ;;
  esac
}

ipp2ppd() {
  if grep -qxF "$1" "$state/unreachable" 2>/dev/null; then
    echo "INFO: Unable to find printer." >&2
    exit 2
  fi
  printf '*PPD-Adobe: "4.3"\n*APAirPrint: True\n*NickName: "Fake Printer-AirPrint"\n'
}

"$tool" "$@"
