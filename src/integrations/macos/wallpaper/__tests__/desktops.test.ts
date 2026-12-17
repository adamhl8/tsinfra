import { describe, expect, it } from "bun:test"

import { toDesktopPictures } from "#integrations/macos/wallpaper/desktops.ts"

describe("toDesktopPictures", () => {
  it("should spell the image the way the script gives it, and keep another display's picture", () => {
    const desktopsRead = {
      resolvedImagePath: "/home/alice/Pictures/wallpaper.jpg",
      isImageThere: true,
      pictures: ["/home/alice/Pictures/wallpaper.jpg", "/System/Library/CoreServices/DefaultDesktop.heic"],
    }

    expect(toDesktopPictures(desktopsRead, "~/dotfiles/wallpaper.jpg")).toStrictEqual(
      new Set(["~/dotfiles/wallpaper.jpg", "/System/Library/CoreServices/DefaultDesktop.heic"]),
    )
  })

  it("should throw when the image isn't there", () => {
    const desktopsRead = { resolvedImagePath: "/home/alice/missing.jpg", isImageThere: false, pictures: [] }

    expect(() => toDesktopPictures(desktopsRead, "~/missing.jpg")).toThrow("The image '~/missing.jpg' doesn't exist")
  })
})
