import { pick } from "remeda"

import type { Host } from "#index.ts"

/** The `pmset` settings to set, by power source, like `{ ac: { sleep: 0 }, battery: { displaysleep: 2 } }`. */
export type PowerSettings = Partial<Record<PowerSource, PowerValues>>

/** One power source's settings, by `pmset` key, like `displaysleep`. */
export type PowerValues = Record<string, number>

export const POWER_SOURCES = ["ac", "battery"] as const

export type PowerSource = (typeof POWER_SOURCES)[number]

/** A setting that `powerSettings` skips, because this Mac's `pmset` doesn't report it. */
interface SkippedSetting {
  source: PowerSource
  key: string
  reason: SkipReason
}

/** Why a setting is skipped: this Mac has no such power source, or `pmset` doesn't report the key under one it has. */
type SkipReason = "noSource" | "unreported"

/** A log about a skipped setting. */
interface SkipLog {
  logKind: keyof Host["log"]
  message: string
}

interface SkipRules {
  logKind: keyof Host["log"]
  toMessage: (setting: SkippedSetting) => string
}

// Log a missing source as info, because a Mac without a battery is expected.
// Log an unreported key as a warning, because it's usually a typo.
const SKIP_RULES: Record<SkipReason, SkipRules> = {
  noSource: {
    logKind: "info",
    toMessage: ({ source, key }) => `This Mac has no '${source}' power source, so '${key}' under it isn't set`,
  },
  unreported: {
    logKind: "warn",
    toMessage: ({ source, key }) =>
      `'${key}' under '${source}' isn't a setting this Mac's pmset reports, so it isn't set`,
  },
}

/** Keeps each source's settings that `keys` also has, and drops a source with none left. */
export const pickSettings = (settings: PowerSettings, keys: PowerSettings): PowerSettings => {
  const entries = POWER_SOURCES.flatMap((source) => {
    const keyNames = Object.keys(keys[source] ?? {})
    const values = pick(settings[source] ?? {}, keyNames)
    return Object.keys(values).length > 0 ? [[source, values] as const] : []
  })
  return Object.fromEntries(entries)
}

/** Returns each setting in `settings` that `supported` doesn't have, which `pickSettings` drops. */
export const toSkippedSettings = (settings: PowerSettings, supported: PowerSettings): SkippedSetting[] =>
  POWER_SOURCES.flatMap((source) => {
    const supportedValues = supported[source]
    const reason = supportedValues === undefined ? "noSource" : "unreported"
    return Object.keys(settings[source] ?? {})
      .filter((key) => supportedValues === undefined || !Object.hasOwn(supportedValues, key))
      .map((key): SkippedSetting => ({ source, key, reason }))
  })

/** Returns the log about `skippedSetting`: info for a missing source, and a warning for an unreported key. */
export const toSkipLog = (skippedSetting: SkippedSetting): SkipLog => {
  const { logKind, toMessage } = SKIP_RULES[skippedSetting.reason]
  return { logKind, message: toMessage(skippedSetting) }
}
