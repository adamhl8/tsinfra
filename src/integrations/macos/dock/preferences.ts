// oxlint-disable new-cap - CFPreferences and Foundation name their functions in PascalCase
import { type } from "arktype"

import type { DockJxa, DockObjectRef } from "#integrations/macos/dock/bridge.ts"

/** What the read script prints: each tile in the Dock's app section, and each wanted app's full path. */
export type DockRead = typeof dockReadSchema.infer

export const dockReadSchema = type("string.json.parse").to({
  tiles: type({ tileType: "string", "url?": "string" }).array(),
  apps: type({ app: "string", path: "string", isInstalled: "boolean" }).array(),
})

export const dockWriteSchema = type("string.json.parse").to({ isQuitRefused: "boolean" })

/** Reads the tiles in the Dock's app section, and expands each of `apps` to a full path, with whether it's there. */
export const readDock = (jxa: DockJxa, apps: readonly string[]) => {
  const { $, ObjC } = jxa
  ObjC.bindFunction("CFPreferencesCopyAppValue", ["id", ["id", "id"]])
  const persistentApps = $.CFPreferencesCopyAppValue($("persistent-apps"), $("com.apple.dock"))
  const tileCount = persistentApps.isNil() ? 0 : Number(persistentApps.count)
  const tiles = []
  for (let index = 0; index < tileCount; index++) {
    const tile = persistentApps.objectAtIndex(index)
    const tileType = ObjC.unwrap(tile.valueForKeyPath($("tile-type")))
    // Read the URL as the Dock stores it, a plain path or a `file://` URL, and leave turning it into a path to the caller.
    const url = ObjC.unwrap(tile.valueForKeyPath($("tile-data.file-data._CFURLString")))
    tiles.push({ tileType, url })
  }

  const appPaths = apps.map((app) => {
    const path = $(app).stringByExpandingTildeInPath
    return { app, path: path.js, isInstalled: $.NSFileManager.defaultManager.fileExistsAtPath(path) }
  })
  return { tiles, apps: appPaths }
}

/**
 * Makes the Dock's app section exactly `apps`, in order, then asks the Dock to quit so it reads them, and launchd
 * starts it again. Prints whether a running Dock refused to quit. Throws when the preferences fail to save.
 */
export const writeDock = (jxa: DockJxa, apps: readonly string[]) => {
  const { $, ObjC } = jxa
  ObjC.import("AppKit")
  ObjC.bindFunction("CFPreferencesSetAppValue", ["void", ["id", "id", "id"]])
  ObjC.bindFunction("CFPreferencesAppSynchronize", ["bool", ["id"]])
  const dockDomain = $("com.apple.dock")

  // Build each tile the way `dockutil` does, because the Dock fills in the rest, like the bookmark and bundle ID.
  const toTile = (app: string): DockObjectRef => {
    const path = $(app).stringByExpandingTildeInPath.js
    // Label the tile with the app's file name, without `.app`, which every app path ends in.
    const label = path.slice(path.lastIndexOf("/") + 1, -".app".length)
    const fileData = $.NSMutableDictionary.dictionary
    fileData.setObjectForKey($(path), $("_CFURLString"))
    fileData.setObjectForKey($.NSNumber.numberWithLongLong(0), $("_CFURLStringType"))
    const tileData = $.NSMutableDictionary.dictionary
    tileData.setObjectForKey(fileData, $("file-data"))
    tileData.setObjectForKey($(label), $("file-label"))
    tileData.setObjectForKey($.NSNumber.numberWithLongLong(41), $("file-type"))
    // Give the tile a random 10-digit GUID, like the ones the Dock makes.
    const guid = Math.floor(Math.random() * 9e9) + 1e9
    const tile = $.NSMutableDictionary.dictionary
    tile.setObjectForKey($.NSNumber.numberWithLongLong(guid), $("GUID"))
    tile.setObjectForKey(tileData, $("tile-data"))
    tile.setObjectForKey($("file-tile"), $("tile-type"))
    return tile
  }

  const tiles = $.NSMutableArray.array
  for (const app of apps) tiles.addObject(toTile(app))
  $.CFPreferencesSetAppValue($("persistent-apps"), tiles, dockDomain)
  if (!$.CFPreferencesAppSynchronize(dockDomain)) throw new Error("Failed to save the Dock's preferences")

  // Quit the Dock the way an app quits, rather than kill it, and leave the kill to the caller when it refuses.
  const runningDock = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(dockDomain).firstObject
  const isQuitRefused = !runningDock.isNil() && !runningDock.terminate
  return { isQuitRefused }
}

/**
 * Waits until a restarted Dock has rewritten every tile in its app section, so a check after it reads the list the Dock
 * kept. The Dock turns each plain path `writeDock` stores into a `file://` URL when it loads the tiles. Returns whether
 * it did before `timeoutSeconds`.
 */
export const waitForDockRewrite = (jxa: DockJxa, timeoutSeconds: number) => {
  const { $, ObjC } = jxa
  ObjC.bindFunction("CFPreferencesCopyAppValue", ["id", ["id", "id"]])
  ObjC.bindFunction("CFPreferencesAppSynchronize", ["bool", ["id"]])
  const dockDomain = $("com.apple.dock")
  const intervalSeconds = 0.25

  // Returns whether no tile still holds a plain path, which `_CFURLStringType` 0 marks.
  const isRewritten = (persistentApps: DockObjectRef) => {
    const tileCount = persistentApps.isNil() ? 0 : Number(persistentApps.count)
    for (let index = 0; index < tileCount; index++) {
      const tile = persistentApps.objectAtIndex(index)
      const urlType = ObjC.unwrap(tile.valueForKeyPath($("tile-data.file-data._CFURLStringType")))
      if (urlType === 0) return false
    }
    return true
  }

  for (let waitedSeconds = 0; waitedSeconds < timeoutSeconds; waitedSeconds += intervalSeconds) {
    // Sync first, so this process reads the Dock's latest save rather than a cached copy.
    $.CFPreferencesAppSynchronize(dockDomain)
    const persistentApps = $.CFPreferencesCopyAppValue($("persistent-apps"), dockDomain)
    if (isRewritten(persistentApps)) return true
    $.NSThread.sleepForTimeInterval(intervalSeconds)
  }
  return false
}
