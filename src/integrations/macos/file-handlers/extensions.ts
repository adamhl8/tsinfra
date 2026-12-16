import type { HandlerLookup } from "#integrations/macos/file-handlers/launch-services.ts"

/** Returns whether macOS made up `contentType` because nothing declares it, which it marks with a `dyn.` prefix. */
export const isDynamicType = (contentType: string) => contentType.startsWith("dyn.")

/**
 * Returns the app to open each extension with, from the extensions of each app. Throws when an app's path or an
 * extension isn't one, or repeats.
 */
export const toExtensionApps = (appExtensions: Record<string, string[]>): Record<string, string> => {
  const extensionApps = new Map<string, string>()
  for (const [app, extensions] of Object.entries(appExtensions)) {
    if (!app.endsWith(".app")) throw new Error(`'${app}' isn't a path to an app, because it doesn't end in '.app'`)
    for (const extension of extensions) {
      if (extension.includes(".")) throw new Error(`Extension '${extension}' has a dot, so write it without one`)
      const name = extension.toLowerCase()
      const otherApp = extensionApps.get(name)
      if (otherApp !== undefined && otherApp !== app)
        throw new Error(`Extension '${name}' is listed under both '${otherApp}' and '${app}'`)
      extensionApps.set(name, app)
    }
  }
  return Object.fromEntries(extensionApps)
}

const assertTypesAgree = (lookups: HandlerLookup[]) => {
  const firstLookups = new Map<string, HandlerLookup>()
  for (const lookup of lookups) {
    const { extension, contentType, app } = lookup
    const firstLookup = firstLookups.getOrInsert(contentType, lookup)
    if (firstLookup.app.path !== app.path) {
      throw new Error(
        `Extensions '${firstLookup.extension}' and '${extension}' are the same type to macOS, '${contentType}', but are listed under different apps`,
      )
    }
  }
}

const toCurrentApp = (lookup: HandlerLookup): string | undefined => {
  const { extension, contentType, app, currentApp } = lookup
  if (app.bundleId === undefined) throw new Error(`'${app.path}' isn't an installed app`)
  if (isDynamicType(contentType))
    throw new Error(`macOS has no content type for extension '${extension}', so nothing can be set for it`)
  if (currentApp === undefined) return undefined

  // Compare bundle IDs lowercased because Launch Services matches them without regard to case.
  const isWantedApp = currentApp.bundleId.toLowerCase() === app.bundleId.toLowerCase()
  return isWantedApp ? app.path : (currentApp.path ?? currentApp.bundleId)
}

/**
 * Returns what the check reports: the path of the app that opens each extension now, leaving out an extension nothing
 * opens. Throws when one can't be set.
 */
export const toCurrentApps = (lookups: HandlerLookup[]): Record<string, string> => {
  const currentApps = lookups.flatMap((lookup) => {
    const currentApp = toCurrentApp(lookup)
    return currentApp === undefined ? [] : [[lookup.extension, currentApp] as const]
  })
  assertTypesAgree(lookups)
  return Object.fromEntries(currentApps)
}
