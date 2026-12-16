// oxlint-disable new-cap - Launch Services names its functions in PascalCase
import { type } from "arktype"

import type { NSBundleRef, NSStringRef, NSURLRef, ObjCBridge, ObjCRef } from "#integrations/macos/jxa.ts"

/** The parts of the JXA bridge that the Launch Services scripts use. */
interface LaunchServicesJxa {
  $: {
    (value?: string): NSStringRef
    kLSRolesAll: number
    LSCopyDefaultRoleHandlerForContentType: (contentType: ObjCRef, role: number) => ObjCRef
    LSSetDefaultRoleHandlerForContentType: (contentType: ObjCRef, role: number, bundleId: ObjCRef) => number
    NSBundle: { bundleWithPath: (path: ObjCRef) => NSBundleRef }
    NSWorkspace: { sharedWorkspace: { URLForApplicationWithBundleIdentifier: (bundleId: ObjCRef) => NSURLRef } }
    UTTypeCreatePreferredIdentifierForTag: (tagClass: ObjCRef, tag: ObjCRef, conformsTo: ObjCRef) => ObjCRef
  }
  ObjC: ObjCBridge
}

/** An extension, its content type, the app wanted for it, and the app that opens it now. */
export interface HandlerLookup {
  extension: string
  contentType: string
  /** The app wanted for the extension. Its `bundleId` is left out when nothing at its path is an app. */
  app: { path: string; bundleId?: string }
  /** The app that opens the extension now, left out when nothing does. Its `path` is left out when it isn't installed. */
  currentApp?: { bundleId: string; path?: string }
}

const handlerLookupSchema = type.declare<HandlerLookup>().type({
  extension: "string",
  contentType: "string",
  app: { path: "string", "bundleId?": "string" },
  "currentApp?": { bundleId: "string", "path?": "string" },
})

export const handlerLookupsSchema = type("string.json.parse").to(handlerLookupSchema.array())

export const contentTypesSchema = type("string.json.parse").to(
  type({ extension: "string", contentType: "string" }).array(),
)

/** Returns the content type macOS gives each of `extensions`. */
export const lookUpContentTypes = (jxa: LaunchServicesJxa, extensions: string[]) => {
  const { $, ObjC } = jxa
  ObjC.import("CoreServices")
  return extensions.map((extension) => {
    const tagClass = $("public.filename-extension")
    const typeRef = $.UTTypeCreatePreferredIdentifierForTag(tagClass, $(extension), $())
    return { extension, contentType: ObjC.unwrap(ObjC.castRefToObject(typeRef)) }
  })
}

/** Looks up each extension in `extensionApps`, which gives the path of the app wanted for it. */
export const lookUpHandlers = (jxa: LaunchServicesJxa, extensionApps: Record<string, string>) => {
  const { $, ObjC } = jxa
  ObjC.import("AppKit")
  ObjC.import("CoreServices")
  const unwrapString = (ref: ObjCRef) => {
    const value = ObjC.unwrap(ObjC.castRefToObject(ref))
    return typeof value === "string" ? value : undefined
  }
  const readApp = (path: string) => {
    const bundle = $.NSBundle.bundleWithPath($(path).stringByExpandingTildeInPath)
    const bundleId = bundle.isNil() || bundle.bundleIdentifier.isNil() ? undefined : bundle.bundleIdentifier.js
    return { path, bundleId }
  }
  const readCurrentApp = (contentType: string | undefined) => {
    if (contentType === undefined) return
    const bundleId = unwrapString($.LSCopyDefaultRoleHandlerForContentType($(contentType), $.kLSRolesAll))
    if (bundleId === undefined) return
    const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier($(bundleId))
    return { bundleId, path: url.isNil() ? undefined : url.path.js }
  }

  return Object.entries(extensionApps).map(([extension, appPath]) => {
    const tagClass = $("public.filename-extension")
    // Leave `contentType` out when macOS gives none, so the schema refuses the lookup.
    const contentType = unwrapString($.UTTypeCreatePreferredIdentifierForTag(tagClass, $(extension), $()))
    return { extension, contentType, app: readApp(appPath), currentApp: readCurrentApp(contentType) }
  })
}

/**
 * Asks Launch Services to make each app in `extensionApps` open its extension. Throws when it refuses one. macOS may
 * ask the user first, and then applies the change after they agree, so only a check afterwards confirms it.
 */
export const setHandlers = (jxa: LaunchServicesJxa, extensionApps: Record<string, string>) => {
  const { $, ObjC } = jxa
  ObjC.import("AppKit")
  ObjC.import("CoreServices")
  for (const [extension, appPath] of Object.entries(extensionApps)) {
    const tagClass = $("public.filename-extension")
    const contentTypeRef = $.UTTypeCreatePreferredIdentifierForTag(tagClass, $(extension), $())
    const contentType = String(ObjC.unwrap(ObjC.castRefToObject(contentTypeRef)))
    const { bundleIdentifier } = $.NSBundle.bundleWithPath($(appPath).stringByExpandingTildeInPath)
    const status = $.LSSetDefaultRoleHandlerForContentType($(contentType), $.kLSRolesAll, bundleIdentifier)
    if (status !== 0)
      throw new Error(`Launch Services rejected '${appPath}' for '${extension}' (${contentType}) with status ${status}`)
  }
}
