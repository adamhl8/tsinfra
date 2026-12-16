import { describe, expect, it } from "bun:test"

import { toCurrentApps, toExtensionApps } from "#integrations/macos/file-handlers/extensions.ts"

const PREVIEW = "/System/Applications/Preview.app"
const ACROBAT = "/Applications/Acrobat.app"

const previewPdf = {
  extension: "pdf",
  contentType: "com.adobe.pdf",
  app: { path: PREVIEW, bundleId: "com.apple.Preview" },
  currentApp: { bundleId: "com.apple.Preview", path: PREVIEW },
}

const previewJpeg = { ...previewPdf, extension: "jpeg", contentType: "public.jpeg" }

describe("toExtensionApps", () => {
  it("should key each app by extension", () => {
    expect(toExtensionApps({ [PREVIEW]: ["jpg", "PNG"], [ACROBAT]: ["pdf"] })).toStrictEqual({
      jpg: PREVIEW,
      png: PREVIEW,
      pdf: ACROBAT,
    })
  })

  it("should refuse an extension listed under two apps", () => {
    expect(() => toExtensionApps({ [PREVIEW]: ["pdf"], [ACROBAT]: ["PDF"] })).toThrow(
      `Extension 'pdf' is listed under both '${PREVIEW}' and '${ACROBAT}'`,
    )
  })

  it("should key an extension named like a property of every object", () => {
    expect(toExtensionApps({ [PREVIEW]: ["constructor"] })).toStrictEqual({ constructor: PREVIEW })
  })

  it("should allow an extension listed twice under one app", () => {
    expect(toExtensionApps({ [PREVIEW]: ["pdf", "PDF"] })).toStrictEqual({ pdf: PREVIEW })
  })

  it("should refuse a path that isn't an app's", () => {
    expect(() => toExtensionApps({ "/Applications/Preview": ["pdf"] })).toThrow(
      "'/Applications/Preview' isn't a path to an app, because it doesn't end in '.app'",
    )
  })

  it("should refuse an extension with a dot", () => {
    expect(() => toExtensionApps({ [PREVIEW]: [".pdf"] })).toThrow(
      "Extension '.pdf' has a dot, so write it without one",
    )
  })
})

describe("toCurrentApps", () => {
  it("should report the wanted app when it opens the extension, whatever the bundle ID's case", () => {
    const currentApp = { bundleId: "com.apple.preview", path: "/Other/Preview.app" }

    expect(toCurrentApps([{ ...previewPdf, currentApp }])).toStrictEqual({ pdf: PREVIEW })
  })

  it("should report the path of another app that opens the extension", () => {
    const app = { path: ACROBAT, bundleId: "com.adobe.Acrobat.Pro" }

    expect(toCurrentApps([{ ...previewPdf, app }])).toStrictEqual({ pdf: PREVIEW })
  })

  it("should report an app that opens the extension but isn't installed by its bundle ID", () => {
    const currentApp = { bundleId: "com.example.gone" }

    expect(toCurrentApps([{ ...previewPdf, currentApp }])).toStrictEqual({ pdf: "com.example.gone" })
  })

  it("should leave out an extension nothing opens", () => {
    const { currentApp: _, ...lookup } = previewPdf

    expect(toCurrentApps([lookup])).toStrictEqual({})
  })

  it("should refuse an app that isn't installed", () => {
    const app = { path: ACROBAT }

    expect(() => toCurrentApps([{ ...previewPdf, app }])).toThrow(`'${ACROBAT}' isn't an installed app`)
  })

  it("should refuse an extension macOS has no type for", () => {
    const lookup = { ...previewPdf, extension: "tsx", contentType: "dyn.age81k652" }

    expect(() => toCurrentApps([lookup])).toThrow(
      "macOS has no content type for extension 'tsx', so nothing can be set for it",
    )
  })

  it("should refuse two apps for extensions that share a type", () => {
    const lookups = [
      { ...previewJpeg, extension: "jpg" },
      { ...previewJpeg, app: { path: ACROBAT, bundleId: "com.adobe.Acrobat.Pro" } },
    ]

    expect(() => toCurrentApps(lookups)).toThrow(
      `Extensions 'jpg' and 'jpeg' are the same type to macOS, 'public.jpeg', but are listed under different apps`,
    )
  })

  it("should allow one app for extensions that share a type", () => {
    const lookups = [{ ...previewJpeg, extension: "jpg" }, previewJpeg]

    expect(toCurrentApps(lookups)).toStrictEqual({ jpg: PREVIEW, jpeg: PREVIEW })
  })
})
