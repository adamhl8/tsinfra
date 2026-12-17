// oxlint-disable new-cap - Foundation and JXA name their functions in PascalCase
import { type } from "arktype"

import type { WallpaperJxa } from "#integrations/macos/wallpaper/bridge.ts"

/** What the read script prints: the image's full path with symlinks resolved, whether it's there, and each picture. */
export type DesktopsRead = typeof desktopsReadSchema.infer

export const desktopsReadSchema = type("string.json.parse").to({
  resolvedImagePath: "string",
  isImageThere: "boolean",
  pictures: "string[]",
})

/**
 * Reads the picture on each display's desktop through `NSWorkspace`, which needs no Automation permission, and resolves
 * `imagePath` the way the pictures are reported, with `~` expanded and symlinks resolved.
 */
export const readDesktops = (jxa: WallpaperJxa, imagePath: string) => {
  const { $, ObjC } = jxa
  ObjC.import("AppKit")
  const resolvedImagePath = $(imagePath).stringByExpandingTildeInPath.stringByResolvingSymlinksInPath
  const isImageThere = $.NSFileManager.defaultManager.fileExistsAtPath(resolvedImagePath)
  const { screens } = $.NSScreen
  const pictures = []
  for (let index = 0; index < Number(screens.count); index++) {
    const pictureUrl = $.NSWorkspace.sharedWorkspace.desktopImageURLForScreen(screens.objectAtIndex(index))
    pictures.push(pictureUrl.path.js)
  }
  return { resolvedImagePath: resolvedImagePath.js, isImageThere, pictures }
}

/**
 * Sets `imagePath` as the picture on every display's desktop through System Events. Other tools that write the
 * wallpaper store directly get reverted, and the old picture comes back.
 */
export const writeDesktops = (jxa: WallpaperJxa, imagePath: string) => {
  const { $, Application } = jxa
  const path = $(imagePath).stringByExpandingTildeInPath.js
  for (const desktop of Application("System Events").desktops()) desktop.picture = path
}

/**
 * Returns the picture on each desktop, with the image spelled the way the script gives it, so a symlink or `~` matches.
 * Throws when the image isn't there.
 */
export const toDesktopPictures = (desktopsRead: DesktopsRead, imagePath: string): Set<string> => {
  const { resolvedImagePath, isImageThere, pictures } = desktopsRead
  if (!isImageThere) throw new Error(`The image '${imagePath}' doesn't exist`)
  const imagePictures = pictures.map((picture) => (picture === resolvedImagePath ? imagePath : picture))
  return new Set(imagePictures)
}
