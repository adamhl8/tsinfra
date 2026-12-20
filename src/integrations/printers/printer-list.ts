import type { Exec, ReadTools } from "#index.ts"
import { LPSTAT_ENV, parseDescriptions, parseDevices } from "#integrations/printers/lpstat.ts"
import { getOwnValue } from "#integrations/utils.ts"

/** A printer's settings, the ones CUPS keeps for what it calls a queue. */
export interface Printer {
  /** The device URI, like a `dnssd://` URI from `lpinfo -v`, or `ipps://printer.lan/ipp/print`. */
  uri: string
  /** The name people see in print dialogs, which CUPS calls `printer-info`. */
  description: string
}

/** Returns each printer's URI, or none when CUPS has no printers, because `lpstat -v` fails then. */
const readDevices = async ({ inspect }: ReadTools) => {
  const { stdout, stderr, exitCode } = await inspect("lpstat -v", { env: LPSTAT_ENV })
  if (exitCode === 0) return parseDevices(stdout)
  // Match the error `lpstat` prints when CUPS has no printers, so a missing `lpstat` or a stopped CUPS still fails.
  if (exitCode === 1 && stderr.includes("No destinations added.")) return {}
  throw new Error(`'lpstat -v' failed with exit code ${exitCode}`)
}

/** Returns every printer on the host with its URI and description. */
export const readPrinters = async (tools: ReadTools) => {
  const devices = await readDevices(tools)
  // Skip `lpstat -l -p` on a host with no printers, because it exits 1 then too.
  if (Object.keys(devices).length === 0) return {}
  const descriptions = parseDescriptions(await tools.read("lpstat -l -p", { env: LPSTAT_ENV }))

  const hostPrinters: Record<string, Printer> = {}
  // Read a printer `lpstat -l -p` doesn't list as having no description, like a temporary one CUPS deleted in between.
  for (const [name, uri] of Object.entries(devices))
    hostPrinters[name] = { uri, description: getOwnValue(descriptions, name) ?? "" }
  return hostPrinters
}

// The `lpadmin` command that adds a printer, and removes what's left of it when that fails.
// Remove the printer after a failed add, because CUPS 2.4 keeps it as a raw queue when it can't reach the device.
// Hide that removal's error, because macOS doesn't keep the printer, and `lpadmin`'s own error says what went wrong.
const ADD_COMMAND =
  'sudo lpadmin -p "$PRINTER_NAME" -E -v "$URI" -m everywhere -D "$DESCRIPTION" || { sudo lpadmin -x "$PRINTER_NAME" 2>/dev/null; exit 1; }'

/** Returns the `lpadmin` command that changes an existing printer's `changes`, and only those. */
const toChangeCommand = (changes: Partial<Printer>) => {
  const uriFlag = changes.uri === undefined ? "" : ' -v "$URI"'
  const descriptionFlag = changes.description === undefined ? "" : ' -D "$DESCRIPTION"'
  return `sudo lpadmin -p "$PRINTER_NAME"${uriFlag}${descriptionFlag}`
}

/** Returns the variables a printer's command reads, leaving out what `printer` doesn't change. */
const toPrinterEnv = (name: string, printer: Partial<Printer>) => {
  const { uri, description } = printer
  // Name the variable `PRINTER_NAME`, because CUPS reads `PRINTER` as the user's default printer.
  const env: Record<string, string> = { PRINTER_NAME: name }
  if (uri !== undefined) env["URI"] = uri
  if (description !== undefined) env["DESCRIPTION"] = description
  return env
}

/**
 * Removes each of `hostPrinters` that `wantedPrinters` doesn't list, then adds or changes each of `unmetPrinters`,
 * which holds a new printer's whole wanted value, and only what differs for a printer the host has.
 */
export const setPrinters = async (
  exec: Exec,
  wantedPrinters: Readonly<Record<string, Printer>>,
  hostPrinters: Readonly<Record<string, Printer>>,
  unmetPrinters: Readonly<Record<string, Partial<Printer>>>,
) => {
  const extraNames = Object.keys(hostPrinters).filter((name) => !Object.hasOwn(wantedPrinters, name))
  for (const name of extraNames)
    // oxlint-disable-next-line no-await-in-loop - remove one printer at a time, so the record keeps its commands in order
    await exec('sudo lpadmin -x "$PRINTER_NAME"', { env: { PRINTER_NAME: name } })

  for (const [name, changes] of Object.entries(unmetPrinters)) {
    const isNewPrinter = !Object.hasOwn(hostPrinters, name)
    const command = isNewPrinter ? ADD_COMMAND : toChangeCommand(changes)
    // oxlint-disable-next-line no-await-in-loop - add or change one printer at a time, so the record keeps its commands in order
    await exec(command, { env: toPrinterEnv(name, changes) })
  }
}
