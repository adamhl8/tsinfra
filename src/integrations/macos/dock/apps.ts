import type { DockRead } from "#integrations/macos/dock/preferences.ts"

/** Throws when an app isn't a path to an app, or is listed twice. */
export const assertAppPaths = (apps: readonly string[]) => {
  const listedApps = new Set<string>()
  for (const app of apps) {
    if (!app.endsWith(".app")) throw new Error(`'${app}' isn't a path to an app, because it doesn't end in '.app'`)
    if (listedApps.has(app)) throw new Error(`'${app}' is listed twice`)
    listedApps.add(app)
  }
}

/** Throws when an app the script lists isn't installed. */
export const assertAppsInstalled = (dockRead: DockRead) => {
  const missingApp = dockRead.apps.find(({ isInstalled }) => !isInstalled)
  if (missingApp !== undefined) throw new Error(`'${missingApp.app}' isn't an installed app`)
}

// Turns a tile's URL into a path, because the Dock stores the plain path it was given until it rewrites the tile as a
// `file://` URL with a trailing slash.
const toTilePath = (url: string) => {
  const path = url.startsWith("file://") ? decodeURIComponent(new URL(url).pathname) : url
  return path.endsWith("/") ? path.slice(0, -1) : path
}

/**
 * Returns the Dock's apps in order, each spelled the way the script lists it, like `~/Applications/Tool.app`. A tile
 * without a file, like a spacer, shows as its type.
 */
export const toDockApps = (dockRead: DockRead): string[] => {
  const { tiles, apps } = dockRead
  const appByPath = new Map(apps.map(({ app, path }) => [path, app]))
  return tiles.map(({ tileType, url }) => {
    if (url === undefined) return tileType
    const path = toTilePath(url)
    return appByPath.get(path) ?? path
  })
}
