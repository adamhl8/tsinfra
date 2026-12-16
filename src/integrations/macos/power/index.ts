import type { Host } from "#index.ts"
import { parsePmset } from "#integrations/macos/power/pmset.ts"
import type { PowerSettings, PowerSource } from "#integrations/macos/power/settings.ts"
import { POWER_SOURCES, pickSettings, toSkipLog, toSkippedSettings } from "#integrations/macos/power/settings.ts"
import { assertPlatform } from "#integrations/utils.ts"

export type { PowerSettings, PowerValues } from "#integrations/macos/power/settings.ts"

const READ_SETTINGS = "pmset -g custom"

// The `pmset` flag that sets each power source's settings.
const SOURCE_FLAGS: Record<PowerSource, string> = { ac: "-c", battery: "-b" }

/**
 * Sets `pmset` settings for each power source, like `{ ac: { sleep: 0 }, battery: { displaysleep: 2 } }`. It skips
 * settings this Mac doesn't report, like battery settings on a Mac without a battery, and logs each one it skips.
 */
export const powerSettings = async (h: Host, settings: PowerSettings) => {
  assertPlatform(h, "darwin", "powerSettings")
  // Read what this Mac reports first, because `pmset` exits 0 for a setting the hardware can't hold and saves nothing.
  const supported = parsePmset(await h.read(READ_SETTINGS))
  const want = pickSettings(settings, supported)
  for (const skippedSetting of toSkippedSettings(settings, supported)) {
    const { logKind, message } = toSkipLog(skippedSetting)
    h.log[logKind](message)
  }

  return h.ensure("Power settings", {
    want,
    check: async ({ read }) => {
      const output = await read(READ_SETTINGS)
      // Keep only the managed keys, because `pmset` reports every setting.
      return pickSettings(parsePmset(output), want)
    },
    fix: async ({ exec }, { unmet }) => {
      for (const source of POWER_SOURCES) {
        const args = Object.entries(unmet[source] ?? {}).map(([key, value]) => `${key} ${String(value)}`)
        // oxlint-disable-next-line no-await-in-loop - run one pmset at a time, so the record keeps its commands in order
        if (args.length > 0) await exec(`sudo pmset ${SOURCE_FLAGS[source]} ${args.join(" ")}`)
      }
    },
  })
}
