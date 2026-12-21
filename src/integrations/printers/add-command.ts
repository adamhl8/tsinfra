import type { Platform } from "#index.ts"

// The end of each add command, which removes the printer when the add fails, because CUPS 2.4 keeps it as a raw queue.
// It hides the removal's own error, because macOS doesn't keep the printer, so there's nothing to remove.
const REMOVE_AFTER_FAILED_ADD = '|| { sudo lpadmin -x "$PRINTER_NAME" 2>/dev/null; exit 1; }'

// The command that adds a printer with IPP Everywhere, the driver CUPS builds from what the device says it supports.
const EVERYWHERE_ADD_COMMAND = `sudo lpadmin -p "$PRINTER_NAME" -E -v "$URI" -m everywhere -D "$DESCRIPTION" ${REMOVE_AFTER_FAILED_ADD}`

// The tool System Settings runs to build a printer's AirPrint driver.
const IPP2PPD = "/System/Library/Printers/Libraries/ipp2ppd"

// Apple's template for that driver, which `IPP2PPD` fills in with what the device says it supports.
const AIRPRINT_TEMPLATE =
  "/System/Library/Frameworks/ApplicationServices.framework/Versions/A/Frameworks/PrintCore.framework/Versions/A/Resources/AirPrint.ppd"

// The command that adds a printer with the AirPrint driver, the way System Settings adds one.
// It turns off sharing like System Settings does, because `lpadmin` shares a new printer by default.
const AIRPRINT_ADD_COMMAND = [
  "ppd=$(mktemp) || exit 1",
  `trap 'rm -f "$ppd"' EXIT`,
  `${IPP2PPD} "$URI" ${AIRPRINT_TEMPLATE} >"$ppd" && sudo lpadmin -p "$PRINTER_NAME" -E -v "$URI" -P "$ppd" -D "$DESCRIPTION" -o printer-is-shared=false ${REMOVE_AFTER_FAILED_ADD}`,
].join("\n")

/**
 * Returns the command that adds a printer, with the AirPrint driver on macOS, and with IPP Everywhere elsewhere. It
 * reads `PRINTER_NAME`, `URI`, and `DESCRIPTION` from its environment.
 */
export const toAddCommand = (platform: Platform) =>
  platform === "darwin" ? AIRPRINT_ADD_COMMAND : EVERYWHERE_ADD_COMMAND
