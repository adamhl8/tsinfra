import type { ObjCBridge, ObjCRef } from "#integrations/macos/jxa.ts"

/** The parts of the JXA bridge that the preferences scripts use. */
export interface PreferencesJxa {
  $: {
    /** Returns `nil` when called without a value. */
    (value?: string): NSObjectRef
    NSArray: ObjCRef
    NSDictionary: ObjCRef
    NSData: ObjCRef & {
      alloc: { initWithBase64EncodedStringOptions: (base64: NSObjectRef, options: number) => NSObjectRef }
    }
    NSMutableArray: { array: NSObjectRef }
    NSMutableDictionary: { dictionary: NSObjectRef }
    NSFileManager: { defaultManager: { fileExistsAtPath: (path: NSObjectRef) => boolean } }
    NSHomeDirectory: () => NSObjectRef
    // The `CFNumberType`, typed as `unknown` because the bridge hands back a string for it.
    CFNumberGetType: (number: NSObjectRef) => unknown
    NSNumber: ObjCRef & {
      numberWithBool: (value: boolean) => NSObjectRef
      numberWithLongLong: (value: number) => NSObjectRef
      numberWithDouble: (value: number) => NSObjectRef
    }
    CFPreferencesCopyValue: (key: NSObjectRef, app: NSObjectRef, user: NSObjectRef, host: NSObjectRef) => NSObjectRef
    // oxlint-disable-next-line max-params - CFPreferences takes its arguments positionally
    CFPreferencesSetValue: (
      key: NSObjectRef,
      value: NSObjectRef,
      app: NSObjectRef,
      user: NSObjectRef,
      host: NSObjectRef,
    ) => void
    CFPreferencesSynchronize: (app: NSObjectRef, user: NSObjectRef, host: NSObjectRef) => boolean
  }
  ObjC: ObjCBridge
}

/**
 * An object the scripts get from the bridge. It types every class the scripts touch as one shape, because the bridge
 * resolves methods at run time. `js` is only read on an `NSString`.
 */
export interface NSObjectRef extends ObjCRef {
  js: string
  isNil: () => boolean
  isKindOfClass: (objCClass: ObjCRef) => boolean
  base64EncodedStringWithOptions: (options: number) => NSObjectRef
  allKeys: NSObjectRef
  objectForKey: (key: NSObjectRef) => NSObjectRef
  mutableCopy: NSObjectRef
  setObjectForKey: (value: NSObjectRef, key: NSObjectRef) => void
  removeObjectForKey: (key: NSObjectRef) => void
  // The count, typed as `unknown` because the bridge hands back a string for it.
  count: unknown
  objectAtIndex: (index: number) => NSObjectRef
  addObject: (value: NSObjectRef) => void
}
