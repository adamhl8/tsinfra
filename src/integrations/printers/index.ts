import { Buffer } from "node:buffer"

import type { Host, Platform, StepNeeds } from "#index.ts"
import { LAST_USED, readDefault, setDefault } from "#integrations/printers/default.ts"
import type { Printer } from "#integrations/printers/printer-list.ts"
import { addOrChangePrinters, readPrinters, removeExtraPrinters } from "#integrations/printers/printer-list.ts"

export type { Printer } from "#integrations/printers/printer-list.ts"

/** The options `printers` takes. */
export interface PrintersOptions<P> {
  /**
   * The name of the printer that's the default, or `"last used"` to follow the last printer used on the current
   * network, which only macOS can do. The default is left alone when omitted.
   */
  default?: Extract<keyof P, string> | typeof LAST_USED
  /** The steps the plan waits for before it checks the printers. */
  needs?: StepNeeds
}

/** What the step compares: every printer by its name, and the default when the script gives one. */
interface PrintersAndDefault {
  printers: Record<string, Printer>
  default?: string
}

// The characters CUPS' `lpadmin` refuses in a printer's name: control characters, space, and `/ \ ? ' " #`.
// `@` is refused too, because `lp -d printer@server` reads what follows it as a server.
const INVALID_NAME_CHARACTER = /[\p{Cc} "#'\/?@\\]/v

// CUPS refuses a printer's name of 128 bytes or more.
const MAX_NAME_BYTES = 127

const LINE_BREAK = /[\n\r]/v

const ASCII_UPPERCASE = /[A-Z]/gv

/** Returns `name` with only its ASCII letters lowercased, the way CUPS' `_cups_strcasecmp` compares names. */
const toFoldedName = (name: string) => name.replaceAll(ASCII_UPPERCASE, (letter) => letter.toLowerCase())

/** Throws when a printer's name is one CUPS refuses. */
const assertValidNames = (wantedPrinters: Readonly<Record<string, Printer>>) => {
  for (const name of Object.keys(wantedPrinters)) {
    const isNameTooLong = Buffer.byteLength(name) > MAX_NAME_BYTES
    if (name === "" || isNameTooLong || INVALID_NAME_CHARACTER.test(name)) {
      throw new Error(
        `'printers' takes a printer name of up to ${MAX_NAME_BYTES} bytes, without spaces, control characters, or any of / \\ ? ' " # @, but got '${name}'`,
      )
    }
  }
}

/** Throws when two printers' names differ only in case, because CUPS takes them as one printer. */
const assertDistinctNames = (wantedPrinters: Readonly<Record<string, Printer>>) => {
  const namesByFoldedName = new Map<string, string>()
  for (const name of Object.keys(wantedPrinters)) {
    const foldedName = toFoldedName(name)
    const sameName = namesByFoldedName.get(foldedName)
    if (sameName !== undefined) {
      throw new Error(
        `'printers' lists one printer twice, as '${sameName}' and '${name}', because CUPS ignores case in a printer's name`,
      )
    }
    namesByFoldedName.set(foldedName, name)
  }
}

/**
 * Throws when a description is empty or has a line break, because `lpstat -l -p` would print the rest of it as a line
 * of its own.
 */
const assertValidDescriptions = (wantedPrinters: Readonly<Record<string, Printer>>) => {
  for (const [name, { description }] of Object.entries(wantedPrinters)) {
    if (description === "" || LINE_BREAK.test(description))
      throw new Error(`'printers' takes a description that isn't empty and has no line breaks, for printer '${name}'`)
  }
}

/** Throws when `defaultPrinter` isn't one of `wantedPrinters`, or is `LAST_USED` on a host that isn't macOS. */
const assertValidDefault = (
  wantedPrinters: Readonly<Record<string, Printer>>,
  defaultPrinter: string,
  platform: Platform,
) => {
  if (defaultPrinter === LAST_USED) {
    if (platform === "darwin") return
    throw new Error(
      `'printers' can follow the last printer used only on a 'darwin' host, but this host is '${platform}'`,
    )
  }
  if (!Object.hasOwn(wantedPrinters, defaultPrinter)) {
    throw new Error(
      `'printers' takes a default that's one of its printers or '${LAST_USED}', but got '${defaultPrinter}'`,
    )
  }
}

/** Returns what the step compares, with `defaultPrinter` only when there is one. */
const toPrintersAndDefault = (
  printers: Record<string, Printer>,
  defaultPrinter: string | undefined,
): PrintersAndDefault => (defaultPrinter === undefined ? { printers } : { printers, default: defaultPrinter })

/**
 * Makes the host's CUPS printers exactly `wantedPrinters`, by name, and sets the default printer when `options` gives
 * one. A printer it adds uses the AirPrint driver on macOS and IPP Everywhere elsewhere, and both ask the device what
 * it supports, so the device must be on and reachable then. Returns the step, for the `needs` of steps that print.
 */
export const printers = async <P extends Record<string, Printer>>(
  h: Host,
  wantedPrinters: P,
  options: PrintersOptions<P> = {},
) => {
  const { default: defaultPrinter, needs = [] } = options
  const { platform } = h.facts
  assertValidNames(wantedPrinters)
  assertDistinctNames(wantedPrinters)
  assertValidDescriptions(wantedPrinters)
  if (defaultPrinter !== undefined) assertValidDefault(wantedPrinters, defaultPrinter, platform)
  const wanted = toPrintersAndDefault(wantedPrinters, defaultPrinter)

  return h.ensure("Printers", {
    needs,
    want: wanted,
    // Read the default only when the script gives one, because the step leaves it alone otherwise.
    check: async (tools) => {
      const hostPrinters = await readPrinters(tools)
      const hostDefault = defaultPrinter === undefined ? undefined : await readDefault(tools, platform)
      return toPrintersAndDefault(hostPrinters, hostDefault)
    },
    fix: async ({ exec }, { got, unmet }) => {
      await removeExtraPrinters(exec, wantedPrinters, got.printers)
      await addOrChangePrinters(exec, got.printers, unmet.printers ?? {}, platform)
      if (unmet.default !== undefined) await setDefault(exec, unmet.default, platform)
    },
  })
}
