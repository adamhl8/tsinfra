import type { EnvOptions } from "#index.ts"

/** An Objective-C object or pointer, as the JXA bridge hands it to a script. */
export interface ObjCRef {
  readonly __objCRef: unique symbol
}

/** An Objective-C object that can be `nil`. */
interface NullableRef extends ObjCRef {
  isNil: () => boolean
}

/** The parts of an `NSString` that the scripts use. */
export interface NSStringRef extends NullableRef {
  js: string
  stringByExpandingTildeInPath: NSStringRef
}

/** The parts of an `NSBundle` that the scripts use. */
export interface NSBundleRef extends NullableRef {
  bundleIdentifier: NSStringRef
  infoDictionary: { objectForKey: (key: ObjCRef) => NullableRef }
}

/** The parts of an `NSURL` that the scripts use. */
export interface NSURLRef extends NullableRef {
  path: NSStringRef
}

/** The parts of the JXA `ObjC` global that the scripts use. */
export interface ObjCBridge {
  import: (framework: string) => void
  castRefToObject: (ref: ObjCRef) => ObjCRef
  unwrap: (ref: ObjCRef) => unknown
  deepUnwrap: (ref: ObjCRef) => unknown
  bindFunction: (name: string, signature: [returnType: string, argumentTypes: string[]]) => void
}

/** A step or tool that runs a command and returns its stdout, like `h.read`, `read`, or `exec`. */
type RunCommand = (command: string, options: EnvOptions) => Promise<string>

// The `osascript` command, which gets the script through `env`, because its quotes and `$` would need escaping in the
// command text.
const OSASCRIPT = 'osascript -l JavaScript -e "$SCRIPT"'

/**
 * Runs `fn` with `args` in `osascript` through `runCommand`, and returns its result as JSON. `fn` must be
 * self-contained, because only its own source reaches `osascript`. It takes `jxa` as `never` so a script can type the
 * bridge parts it uses, because `osascript` hands it the real `$`, `ObjC`, and `Application`.
 */
export const runJxa = async <A extends unknown[]>(
  runCommand: RunCommand,
  fn: (jxa: never, ...args: A) => unknown,
  ...args: A
): Promise<string> => {
  const script = `JSON.stringify((${fn.toString()})({ $, ObjC, Application }, ...${JSON.stringify(args)}))`
  return runCommand(OSASCRIPT, { env: { SCRIPT: script } })
}
