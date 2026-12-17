import { describe, expect, it } from "bun:test"

import { toDockApps } from "#integrations/macos/dock/apps.ts"

describe("toDockApps", () => {
  it("should read a tile the Dock rewrote as a URL, one it hasn't yet, and a spacer, in order", () => {
    const tiles = [
      { tileType: "file-tile", url: "file:///Applications/Visual%20Studio%20Code.app/" },
      { tileType: "spacer-tile" },
      { tileType: "file-tile", url: "/Applications/Zen.app" },
    ]

    expect(toDockApps({ tiles, apps: [] })).toStrictEqual([
      "/Applications/Visual Studio Code.app",
      "spacer-tile",
      "/Applications/Zen.app",
    ])
  })

  it("should spell an app the way the script lists it", () => {
    const tiles = [{ tileType: "file-tile", url: "file:///home/alice/Applications/Tool.app/" }]
    const apps = [{ app: "~/Applications/Tool.app", path: "/home/alice/Applications/Tool.app", isInstalled: true }]

    expect(toDockApps({ tiles, apps })).toStrictEqual(["~/Applications/Tool.app"])
  })
})
