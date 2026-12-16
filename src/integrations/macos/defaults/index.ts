import type { Host } from "#index.ts"
import { formatMisplacedKey, toMisplacedKeys } from "#integrations/macos/defaults/misplaced-keys.ts"
import { parseStoredDefaults, readPreferences } from "#integrations/macos/defaults/read.ts"
import type { PlainDefaults } from "#integrations/macos/defaults/value.ts"
import { toCurrentDefaults, toReadRequests, toScopedDomains } from "#integrations/macos/defaults/value.ts"
import { writePreferences } from "#integrations/macos/defaults/write.ts"
import { runJxa } from "#integrations/macos/jxa.ts"
import { assertPlatform } from "#integrations/utils.ts"

export type {
  DefaultsData,
  DefaultsDict,
  DefaultsItem,
  DefaultsValue,
  DomainDefaults,
  PlainDefaults,
} from "#integrations/macos/defaults/value.ts"
export { data } from "#integrations/macos/defaults/value.ts"

/**
 * Sets each `defaults` key in `settings`, given as `{ domain: { key: value } }`, with `-currentHost` ones under
 * `currentHost`. A dict sets only its listed entries, at every level, and leaves the rest of the stored dict alone.
 * `null` removes a key, and every other value replaces the stored one. Logs a warning about a key that's set only in
 * the host scope it isn't declared in.
 */
export const macosDefaults = async (h: Host, settings: PlainDefaults) => {
  assertPlatform(h, "darwin", "macosDefaults")
  const requests = toReadRequests(settings)

  return h.ensure("macOS defaults", {
    want: settings,
    check: async ({ read }) => {
      const output = await runJxa(read, readPreferences, requests)
      const stored = parseStoredDefaults(output)
      const messages = toMisplacedKeys(settings, stored).map(formatMisplacedKey)
      for (const message of messages) h.log.warn(message)
      return toCurrentDefaults(settings, stored)
    },
    fix: async ({ exec }, { unmet }) => {
      const writes = toScopedDomains(unmet)
      await runJxa(exec, writePreferences, writes)
    },
  })
}
