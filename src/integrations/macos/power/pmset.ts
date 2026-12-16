import { regex } from "arkregex"

import type { PowerSettings, PowerSource } from "#integrations/macos/power/settings.ts"

// A setting line of `pmset -g custom` with a number, like ` displaysleep         10`.
// It leaves out a line like `Sleep On Power Button 1`, whose label isn't a `pmset` key, and `hibernatefile`, a path.
// oxlint-disable-next-line unicorn/prefer-string-raw - arkregex infers no groups from `String.raw`
const SETTING_LINE = regex("^ (?<key>\\S+)\\s+(?<value>\\d+)$", "v")

/** Returns the power source a section header of `pmset -g custom` names, like `AC Power:`, for the lines under it. */
const toHeaderSource = (line: string): PowerSource | undefined => {
  if (line === "AC Power:") return "ac"
  if (line === "Battery Power:") return "battery"
  return undefined
}

/** Returns the numeric settings in `pmset -g custom` output, by power source. */
export const parsePmset = (output: string): PowerSettings => {
  const settings = new Map<PowerSource, Map<string, number>>()
  let source: PowerSource | undefined
  for (const line of output.split("\n")) {
    source = toHeaderSource(line.trim()) ?? source
    const setting = SETTING_LINE.exec(line)?.groups
    if (source === undefined || setting === undefined) continue
    const values = settings.getOrInsert(source, new Map<string, number>())
    values.set(setting.key, Number(setting.value))
  }
  const entries = Array.from(
    settings,
    ([settingsSource, values]) => [settingsSource, Object.fromEntries(values)] as const,
  )
  return Object.fromEntries(entries)
}
