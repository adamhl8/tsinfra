import { sumBy } from "remeda"

import generatedIds from "#integrations/macos/defaults/hotkeys/ids.json" with { type: "json" }
import type { LayoutKeyCodes } from "#integrations/macos/defaults/hotkeys/layout.ts"
import type { DefaultsDict, DomainDefaults } from "#integrations/macos/defaults/value.ts"
import { getOwnValue } from "#integrations/utils.ts"

const HOTKEY_IDS = {
  ...generatedIds,
  // Dictation's ID, which Apple's shortcut tables leave out, so its name is tsinfra's own.
  dictation: "164",
}

// The bits of `NSEventModifierFlags`, from AppKit's `NSEvent.h`.
const MODIFIERS = {
  control: 2 ** 18,
  option: 2 ** 19,
  shift: 2 ** 17,
  command: 2 ** 20,
}

/** The macOS hotkeys to set, by the label System Settings gives them, like `showSpotlightSearch`. */
export type Hotkeys = Partial<Record<HotkeyName, Hotkey>>

type HotkeyName = keyof typeof HOTKEY_IDS

// oxlint-disable-next-line typescript/consistent-type-definitions - an interface isn't assignable to `DefaultsDict`
type Hotkey = {
  enabled: boolean
  /**
   * The key combination: its modifiers, then the character that the key types without Shift on the host's keyboard
   * layout, like `/` for `?`. Leaves the current combination alone when omitted.
   */
  shortcut?: Shortcut
}

type Shortcut = [...modifiers: Modifier[], character: string]

type Modifier = keyof typeof MODIFIERS

export const HOTKEYS_DOMAIN = "com.apple.symbolichotkeys"

const isHotkeyName = (name: string): name is HotkeyName => Object.hasOwn(HOTKEY_IDS, name)

const toModifierFlags = (modifierNames: string[], shortcutText: string) =>
  sumBy(modifierNames, (name) => {
    const flag = getOwnValue(MODIFIERS, name)
    if (flag === undefined) throw new Error(`Unknown modifier '${name}' in shortcut '${shortcutText}'`)
    return flag
  })

const toEntry = (hotkey: Hotkey, keyCodes: LayoutKeyCodes): DefaultsDict => {
  const { enabled, shortcut } = hotkey
  if (shortcut === undefined) return { enabled }

  const shortcutText = shortcut.join("+")
  const character = shortcut.at(-1) ?? ""
  const characterCode = character.codePointAt(0)
  const keyCode = getOwnValue(keyCodes, character)
  if (characterCode === undefined || keyCode === undefined)
    throw new Error(`No key types '${character}' without Shift on this Mac, for shortcut '${shortcutText}'`)

  const modifiers = toModifierFlags(shortcut.slice(0, -1), shortcutText)
  return { enabled, value: { type: "standard", parameters: [characterCode, keyCode, modifiers] } }
}

/** Returns the defaults that set `hotkeys`, with each shortcut's key code taken from `keyCodes`. */
export const toHotkeyDefaults = (hotkeys: Hotkeys, keyCodes: LayoutKeyCodes): DomainDefaults => {
  const entries = Object.entries(hotkeys).map(([name, hotkey]) => {
    if (!isHotkeyName(name)) throw new Error(`Unknown hotkey '${name}'`)
    return [HOTKEY_IDS[name], toEntry(hotkey, keyCodes)] as const
  })
  return { [HOTKEYS_DOMAIN]: { AppleSymbolicHotKeys: Object.fromEntries(entries) } }
}
