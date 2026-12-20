import { regex } from "arkregex"

// The variables every `lpstat` gets, because its words are localized, and the parsers read the English ones.
export const LPSTAT_ENV = { LC_ALL: "C" }

// A line of `lpstat -v`, like `device for Office_Printer: ipp://printer.lan/ipp/print`.
// A printer's name has no spaces, so the first `: ` ends it, even in a name with a colon.
// oxlint-disable-next-line unicorn/prefer-string-raw - arkregex infers no groups from `String.raw`
const DEVICE_LINE = regex("^device for (?<name>\\S+): (?<uri>.+)$", "v")

// The line that starts a printer's block in `lpstat -l -p`, like `printer Office_Printer is idle.  enabled since ...`.
// oxlint-disable-next-line unicorn/prefer-string-raw - arkregex infers no groups from `String.raw`
const PRINTER_LINE = regex("^printer (?<name>\\S+) ", "v")

// The indented `Description:` line in a printer's block of `lpstat -l -p`.
// oxlint-disable-next-line unicorn/prefer-string-raw - arkregex infers no groups from `String.raw`
const DESCRIPTION_LINE = regex("^\\s+Description: (?<description>.*)$", "v")

// The line of `lpstat -d` that names the default, rather than `no system default destination`.
// oxlint-disable-next-line unicorn/prefer-string-raw - arkregex infers no groups from `String.raw`
const DEFAULT_LINE = regex("^system default destination: (?<name>\\S+)$", "v")

/** Returns each printer's device URI from `lpstat -v`, by its name. */
export const parseDevices = (output: string): Record<string, string> => {
  const entries = output.split("\n").flatMap((line) => {
    const device = DEVICE_LINE.exec(line)?.groups
    return device === undefined ? [] : [[device.name, device.uri] as const]
  })
  return Object.fromEntries(entries)
}

/** Returns each printer's description from `lpstat -l -p`, by its name. */
export const parseDescriptions = (output: string): Record<string, string> => {
  const descriptions: Record<string, string> = {}
  let name: string | undefined
  for (const line of output.split("\n")) {
    name = PRINTER_LINE.exec(line)?.groups.name ?? name
    const description = DESCRIPTION_LINE.exec(line)?.groups.description
    if (name !== undefined && description !== undefined) descriptions[name] = description
  }
  return descriptions
}

/** Returns the printer `lpstat -d` names as the default, or undefined when there's none. */
export const parseDefault = (output: string): string | undefined => DEFAULT_LINE.exec(output.trim())?.groups.name
