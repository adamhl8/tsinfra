import type { Host, StepNeeds } from "#index.ts"
import { assertAppPaths, assertAppsInstalled, toDockApps } from "#integrations/macos/dock/apps.ts"
import {
  dockReadSchema,
  dockWriteSchema,
  readDock,
  waitForDockRewrite,
  writeDock,
} from "#integrations/macos/dock/preferences.ts"
import { runJxa } from "#integrations/macos/jxa.ts"
import { assertPlatform } from "#integrations/utils.ts"

// How long the fix waits for a restarted Dock to load the tiles. It's back within a second or two.
const DOCK_REWRITE_TIMEOUT_SECONDS = 10

/** The options `dockApps` takes. */
export interface DockAppsOptions {
  /** The steps that install the apps. The plan waits for them instead of failing on an app that isn't there yet. */
  needs?: StepNeeds
}

/**
 * Makes the apps in the Dock exactly `apps`, in order, given as `.app` paths. It writes the Dock's preferences, because
 * macOS has no API for the Dock, then restarts the Dock so it reads them.
 */
export const dockApps = async (h: Host, apps: readonly string[], options: DockAppsOptions = {}) => {
  const { needs = [] } = options
  assertPlatform(h, "darwin", "dockApps")
  assertAppPaths(apps)

  return h.ensure("Dock apps", {
    needs,
    want: apps,
    // Look up the apps here, not before the step, so `needs` covers them.
    check: async ({ read }) => {
      const output = await runJxa(read, readDock, apps)
      const dockRead = dockReadSchema.assert(output)
      assertAppsInstalled(dockRead)
      return toDockApps(dockRead)
    },
    fix: async ({ exec }) => {
      const output = await runJxa(exec, writeDock, apps)
      const { isQuitRefused } = dockWriteSchema.assert(output)
      if (isQuitRefused) await exec("killall Dock")
      // Wait for the restarted Dock to rewrite the tiles, because a Dock that was already starting can save its own list
      // over this one, and verify would otherwise read this one first.
      await runJxa(exec, waitForDockRewrite, DOCK_REWRITE_TIMEOUT_SECONDS)
    },
  })
}
