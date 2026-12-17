import type { ObjCBridge, ObjCRef } from "#integrations/macos/jxa.ts"

/** The parts of the JXA bridge that the Dock scripts use. */
export interface DockJxa {
  $: {
    /** Returns `nil` when called without a value. */
    (value?: string): DockObjectRef
    NSMutableArray: { array: DockObjectRef }
    NSMutableDictionary: { dictionary: DockObjectRef }
    NSNumber: { numberWithLongLong: (value: number) => DockObjectRef }
    NSFileManager: { defaultManager: { fileExistsAtPath: (path: DockObjectRef) => boolean } }
    NSThread: { sleepForTimeInterval: (seconds: number) => void }
    NSRunningApplication: { runningApplicationsWithBundleIdentifier: (bundleId: DockObjectRef) => DockObjectRef }
    CFPreferencesCopyAppValue: (key: DockObjectRef, app: DockObjectRef) => DockObjectRef
    CFPreferencesSetAppValue: (key: DockObjectRef, value: DockObjectRef, app: DockObjectRef) => void
    CFPreferencesAppSynchronize: (app: DockObjectRef) => boolean
  }
  ObjC: ObjCBridge
}

/**
 * An object the Dock scripts get from the bridge. It types every class the scripts touch as one shape, because the
 * bridge resolves methods at run time. `js` is only read on an `NSString`.
 */
export interface DockObjectRef extends ObjCRef {
  js: string
  isNil: () => boolean
  stringByExpandingTildeInPath: DockObjectRef
  valueForKeyPath: (keyPath: DockObjectRef) => DockObjectRef
  setObjectForKey: (value: DockObjectRef, key: DockObjectRef) => void
  addObject: (value: DockObjectRef) => void
  // The count, typed as `unknown` because the bridge hands back a string for it.
  count: unknown
  objectAtIndex: (index: number) => DockObjectRef
  firstObject: DockObjectRef
  terminate: boolean
}
