import { mergeDeep } from "remeda"

import type { Host, StepNeeds } from "#index.ts"
import type { Hotkeys } from "#integrations/macos/defaults/hotkeys.ts"
import { HOTKEYS_DOMAIN, toHotkeyDefaults } from "#integrations/macos/defaults/hotkeys.ts"
import type { LayoutKeyCodes } from "#integrations/macos/defaults/hotkeys/layout.ts"
import { layoutKeyCodesSchema, lookUpKeyCodes } from "#integrations/macos/defaults/hotkeys/layout.ts"
import { formatMisplacedKey, toMisplacedKeys } from "#integrations/macos/defaults/misplaced-keys.ts"
import { parseStoredDefaults, readPreferences } from "#integrations/macos/defaults/read.ts"
import type { PlainDefaults } from "#integrations/macos/defaults/value.ts"
import { toCurrentDefaults, toReadRequests, toScopedDomains } from "#integrations/macos/defaults/value.ts"
import { writePreferences } from "#integrations/macos/defaults/write.ts"
import { runJxa } from "#integrations/macos/jxa.ts"
import type { LabelOptions } from "#integrations/utils.ts"
import { assertPlatform, toLabeledName } from "#integrations/utils.ts"

export type { Hotkeys } from "#integrations/macos/defaults/hotkeys.ts"
export type {
  DefaultsData,
  DefaultsDict,
  DefaultsItem,
  DefaultsValue,
  DomainDefaults,
  PlainDefaults,
} from "#integrations/macos/defaults/value.ts"
export { data } from "#integrations/macos/defaults/value.ts"

const ACTIVATE_SETTINGS =
  "/System/Library/PrivateFrameworks/SystemAdministration.framework/Resources/activateSettings -u"

/** The defaults to set, plus the macOS hotkeys. */
export interface MacosDefaults extends PlainDefaults {
  /** The hotkeys to set by name. Use this instead of `com.apple.symbolichotkeys`, except for a hotkey it can't name. */
  hotkeys?: Hotkeys
}

/** The options `macosDefaults` takes. */
export interface MacosDefaultsOptions extends LabelOptions {
  /** The steps the plan waits for before it checks the defaults. */
  needs?: StepNeeds
}

const readKeyCodes = async (h: Host): Promise<LayoutKeyCodes> => {
  const output = await runJxa(h.read, lookUpKeyCodes)
  return layoutKeyCodesSchema.assert(output)
}

// Read the keyboard layout only for a shortcut, because only a shortcut needs a key code.
const resolveHotkeys = async (h: Host, defaults: MacosDefaults): Promise<PlainDefaults> => {
  const { hotkeys, ...plainDefaults } = defaults
  if (hotkeys === undefined) return plainDefaults
  const hasShortcut = Object.values(hotkeys).some(({ shortcut }) => shortcut !== undefined)
  const keyCodes = hasShortcut ? await readKeyCodes(h) : {}
  return mergeDeep(plainDefaults, toHotkeyDefaults(hotkeys, keyCodes))
}

/**
 * Sets each key in `defaults`, given as `{ domain: { key: value } }`, with `-currentHost` ones under `currentHost`. A
 * dict sets only its listed entries, at every level, and leaves the rest of the stored dict alone. `null` removes a
 * key, and every other value replaces the stored one. Logs a warning about a key that's set only in the host scope it
 * isn't declared in.
 *
 * `hotkeys` sets macOS hotkeys by name, and wins over the same hotkey under `com.apple.symbolichotkeys`.
 */
export const macosDefaults = async (h: Host, defaults: MacosDefaults, options: MacosDefaultsOptions = {}) => {
  const { label, needs = [] } = options
  assertPlatform(h, "darwin", "macosDefaults")
  const plainDefaults = await resolveHotkeys(h, defaults)
  const requests = toReadRequests(plainDefaults)
  const stepName = toLabeledName("macOS defaults", label)

  return h.ensure(stepName, {
    needs,
    want: plainDefaults,
    check: async ({ read }) => {
      const output = await runJxa(read, readPreferences, requests)
      const stored = parseStoredDefaults(output)
      const messages = toMisplacedKeys(plainDefaults, stored).map(formatMisplacedKey)
      for (const message of messages) h.log.warn(message)
      return toCurrentDefaults(plainDefaults, stored)
    },
    fix: async ({ exec }, { unmet }) => {
      const writes = toScopedDomains(unmet)
      await runJxa(exec, writePreferences, writes)
      // Apply changed hotkeys now, because macOS otherwise picks them up at the next login.
      if (Object.hasOwn(writes.anyHost, HOTKEYS_DOMAIN)) await exec(ACTIVATE_SETTINGS)
    },
  })
}
