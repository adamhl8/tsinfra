import type { ObjCBridge, ObjCRef } from "#integrations/macos/jxa.ts"

/** The parts of the JXA bridge that the wallpaper scripts use. */
export interface WallpaperJxa {
  $: {
    (value: string): WallpaperObjectRef
    NSFileManager: { defaultManager: { fileExistsAtPath: (path: WallpaperObjectRef) => boolean } }
    NSScreen: { screens: WallpaperObjectRef }
    NSWorkspace: { sharedWorkspace: { desktopImageURLForScreen: (screen: WallpaperObjectRef) => WallpaperObjectRef } }
  }
  ObjC: ObjCBridge
  Application: (name: "System Events") => SystemEvents
}

/**
 * An object the wallpaper scripts get from the bridge. It types every class the scripts touch as one shape, because the
 * bridge resolves methods at run time. `js` is only read on an `NSString`.
 */
interface WallpaperObjectRef extends ObjCRef {
  js: string
  stringByExpandingTildeInPath: WallpaperObjectRef
  stringByResolvingSymlinksInPath: WallpaperObjectRef
  // The count, typed as `unknown` because the bridge hands back a string for it.
  count: unknown
  objectAtIndex: (index: number) => WallpaperObjectRef
  path: WallpaperObjectRef
}

/** The parts of System Events that the wallpaper scripts use. */
interface SystemEvents {
  /** Each display's desktop. Setting a desktop's `picture` to a path shows that image on it. */
  desktops: () => { picture: string }[]
}
