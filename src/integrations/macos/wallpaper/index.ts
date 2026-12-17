import type { Host, StepNeeds } from "#index.ts"
import { runJxa } from "#integrations/macos/jxa.ts"
import {
  desktopsReadSchema,
  readDesktops,
  toDesktopPictures,
  writeDesktops,
} from "#integrations/macos/wallpaper/desktops.ts"
import { assertPlatform } from "#integrations/utils.ts"

/** The options `wallpaper` takes. */
export interface WallpaperOptions {
  /** The steps that put the image on the host. The plan waits for them instead of failing on a missing image. */
  needs?: StepNeeds
}

/** Sets the image at `imagePath` on the host as the picture on every display's desktop. */
export const wallpaper = async (h: Host, imagePath: string, options: WallpaperOptions = {}) => {
  const { needs = [] } = options
  assertPlatform(h, "darwin", "wallpaper")

  return h.ensure("Wallpaper", {
    needs,
    // Want a set, because each display has a picture, and the set shows one that differs as extra.
    want: new Set([imagePath]),
    // Look up the image here, not before the step, so `needs` covers an earlier step that writes it.
    check: async ({ read }) => {
      const output = await runJxa(read, readDesktops, imagePath)
      const desktopsRead = desktopsReadSchema.assert(output)
      return toDesktopPictures(desktopsRead, imagePath)
    },
    fix: async ({ exec }) => {
      await runJxa(exec, writeDesktops, imagePath)
    },
    // Check again for up to 10 seconds, because the new picture can take a moment to show, like the first Aerial set.
    verify: { timeout: 10_000 },
  })
}
