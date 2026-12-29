import type { Host, StepNeeds } from "#index.ts"
import { isDynamicType, toCurrentApps, toExtensionApps } from "#integrations/macos/file-handlers/extensions.ts"
import { infoPlistLookupSchema, lookUpInfoPlistKey } from "#integrations/macos/file-handlers/info-plist.ts"
import {
  contentTypesSchema,
  handlerLookupsSchema,
  lookUpContentTypes,
  lookUpHandlers,
  setHandlers,
} from "#integrations/macos/file-handlers/launch-services.ts"
import { runJxa } from "#integrations/macos/jxa.ts"
import type { LabelOptions } from "#integrations/utils.ts"
import { assertPlatform, toLabeledName } from "#integrations/utils.ts"

const APPROVAL_PROMPT = "Approve the prompts macOS shows for each file handler."

/** The options `fileHandlers` takes. */
export interface FileHandlersOptions extends LabelOptions {
  /** The steps that install the apps. The plan waits for them instead of failing on an app that isn't there yet. */
  needs?: StepNeeds
}

/**
 * Sets the app that opens each file extension, given as `{ appPath: extensions }`, then waits for the user to approve
 * the changes macOS asks about. It goes through the Launch Services API, because `lsd` keeps handlers in memory and
 * overwrites edits to its plist.
 */
export const fileHandlers = async (
  h: Host,
  appExtensions: Record<string, string[]>,
  options: FileHandlersOptions = {},
) => {
  const { label, needs = [] } = options
  assertPlatform(h, "darwin", "fileHandlers")
  const extensionApps = toExtensionApps(appExtensions)
  const stepName = toLabeledName("File handlers", label)

  return h.manual(stepName, {
    needs,
    want: extensionApps,
    // Look up everything here, not before the step, so `needs` covers it.
    check: async ({ read }) => {
      const output = await runJxa(read, lookUpHandlers, extensionApps)
      const validLookups = handlerLookupsSchema.assert(output)
      return toCurrentApps(validLookups)
    },
    fix: async ({ exec }, { unmet }) => {
      // Send every request at once, because macOS groups some of them into one prompt.
      await runJxa(exec, setHandlers, unmet)
    },
    prompt: APPROVAL_PROMPT,
    // Verify on a timer too, because the user approves the changes in macOS's prompts, not at the terminal.
    autoVerify: true,
  })
}

/** Returns the ones in `extensions` that macOS has a content type for, so `fileHandlers` can set them. */
export const readKnownExtensions = async (h: Host, extensions: string[]): Promise<string[]> => {
  assertPlatform(h, "darwin", "readKnownExtensions")
  const output = await runJxa(h.read, lookUpContentTypes, extensions)
  const contentTypes = contentTypesSchema.assert(output)
  return contentTypes.filter(({ contentType }) => !isDynamicType(contentType)).map(({ extension }) => extension)
}

/**
 * Returns the value of `key` in the `Info.plist` of the app at `appPath`, or undefined when there's no app. Fails when
 * the app doesn't have the key.
 */
export const readInfoPlist = async (h: Host, appPath: string, key: string): Promise<unknown> => {
  assertPlatform(h, "darwin", "readInfoPlist")
  const output = await runJxa(h.read, lookUpInfoPlistKey, appPath, key)
  const lookup = infoPlistLookupSchema.assert(output)
  if (lookup.kind === "noApp") return undefined
  if (lookup.kind === "noKey") throw new Error(`The app at '${appPath}' has no '${key}' in its Info.plist`)
  return lookup.value
}
