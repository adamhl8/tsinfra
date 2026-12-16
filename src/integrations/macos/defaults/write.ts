// oxlint-disable new-cap - CFPreferences and Foundation name their functions in PascalCase
import type { NSObjectRef, PreferencesJxa } from "#integrations/macos/defaults/bridge.ts"
import type {
  DefaultsData,
  DefaultsDict,
  DefaultsItem,
  DefaultsValue,
  ScopedDomains,
} from "#integrations/macos/defaults/value.ts"

/**
 * Sets each domain's keys in `writes`, then saves the domain, and throws when one fails to save. A dict merges into the
 * stored dict at every level, `null` removes the key, and every other value replaces the stored one.
 */
export const writePreferences = (jxa: PreferencesJxa, writes: ScopedDomains<Record<string, DefaultsValue>>) => {
  const { $, ObjC } = jxa
  ObjC.bindFunction("CFPreferencesCopyValue", ["id", ["id", "id", "id", "id"]])
  ObjC.bindFunction("CFPreferencesSetValue", ["void", ["id", "id", "id", "id", "id"]])
  ObjC.bindFunction("CFPreferencesSynchronize", ["bool", ["id", "id", "id"]])
  const user = $("kCFPreferencesCurrentUser")
  const toHost = (isCurrentHost: boolean) => $(isCurrentHost ? "kCFPreferencesCurrentHost" : "kCFPreferencesAnyHost")
  // Address a sandboxed app by its container's plist path, because CFPreferences only looks in ~/Library/Preferences.
  const toApplication = (domain: string, isCurrentHost: boolean) => {
    if (domain === "NSGlobalDomain") return $("kCFPreferencesAnyApplication")
    const homeDirectory = $.NSHomeDirectory().js
    const containerPreferences = `${homeDirectory}/Library/Containers/${domain}/Data/Library/Preferences`
    const hasContainer = $.NSFileManager.defaultManager.fileExistsAtPath($(containerPreferences))
    // Refuse because CFPreferences ignores the host for a plist path, so the value would land in the app's normal plist.
    if (isCurrentHost && hasContainer)
      throw new Error(`Current host defaults for sandboxed app '${domain}' aren't supported`)
    const applicationId = hasContainer ? `${containerPreferences}/${domain}` : domain
    return $(applicationId)
  }

  // Match how `data` encodes data: a dict with only a `$data` string.
  // oxlint-disable-next-line unicorn/consistent-function-scoping - only this function's source reaches `osascript`
  const isData = (value: DefaultsData | DefaultsDict): value is DefaultsData =>
    typeof value.$data === "string" && Object.keys(value).length === 1
  // Keep this in step with `isDict` in `value.ts`, which narrows the check to the same dicts this merges.
  const isDict = (value: DefaultsValue): value is DefaultsDict =>
    typeof value === "object" && value !== null && !Array.isArray(value) && !isData(value)

  // Keep this converter here, not shared, because only this function's source reaches `osascript`.
  // Build each number with its type, because the bridge would pick one on its own.
  const toObject = (value: DefaultsItem): NSObjectRef => {
    if (typeof value === "boolean") return $.NSNumber.numberWithBool(value)
    if (typeof value === "number")
      return Number.isInteger(value) ? $.NSNumber.numberWithLongLong(value) : $.NSNumber.numberWithDouble(value)
    if (typeof value === "string") return $(value)
    if (Array.isArray(value)) {
      const { array } = $.NSMutableArray
      for (const item of value) array.addObject(toObject(item))
      return array
    }
    if (isData(value)) return $.NSData.alloc.initWithBase64EncodedStringOptions($(value.$data), 0)
    const dict = $.NSMutableDictionary.dictionary
    for (const [entryKey, entryValue] of Object.entries(value)) dict.setObjectForKey(toObject(entryValue), $(entryKey))
    return dict
  }

  // Returns undefined for a value to remove.
  const toMergedObject = (stored: NSObjectRef, value: DefaultsValue): NSObjectRef | undefined => {
    if (value === null) return undefined
    if (!isDict(value)) return toObject(value)

    // Start from the stored dict, or an empty one when the stored value isn't a dict, and set the listed entries.
    const isStoredDict = !stored.isNil() && stored.isKindOfClass($.NSDictionary)
    const mergedDict = isStoredDict ? stored.mutableCopy : $.NSMutableDictionary.dictionary
    const entries = Object.entries(value)
    for (const [entryName, entryValue] of entries) {
      const entryKey = $(entryName)
      const entryObject = toMergedObject(mergedDict.objectForKey(entryKey), entryValue)
      if (entryObject === undefined) mergedDict.removeObjectForKey(entryKey)
      else mergedDict.setObjectForKey(entryObject, entryKey)
    }

    // Leave an unset dict unset when its entries only remove keys.
    const onlyRemovesKeys = entries.length > 0 && Number(mergedDict.count) === 0
    return stored.isNil() && onlyRemovesKeys ? undefined : mergedDict
  }

  const writeDomains = (domains: Record<string, Record<string, DefaultsValue>>, isCurrentHost: boolean) => {
    const host = toHost(isCurrentHost)
    for (const [domain, values] of Object.entries(domains)) {
      const application = toApplication(domain, isCurrentHost)
      for (const [keyName, value] of Object.entries(values)) {
        const key = $(keyName)
        const stored = $.CFPreferencesCopyValue(key, application, user, host)
        // Pass `nil` for an undefined object because CFPreferences removes the key then.
        const object = toMergedObject(stored, value) ?? $()
        $.CFPreferencesSetValue(key, object, application, user, host)
      }
      const isSaved = $.CFPreferencesSynchronize(application, user, host)
      if (!isSaved) throw new Error(`Failed to save preferences for '${domain}'`)
    }
  }

  writeDomains(writes.anyHost, false)
  writeDomains(writes.currentHost, true)
}
