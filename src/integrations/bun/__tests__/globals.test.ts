import { describe, expect, it } from "bun:test"
import path from "node:path"

import bun from "bun"

import { parseGlobals } from "#integrations/bun/globals.ts"

const BUN_PM_LS_GLOBAL = path.join(import.meta.dir, "fixtures/bun-pm-ls-global.txt")

describe("parseGlobals", () => {
  it("should read each package's version from colored output, keyed by its spec or its name", async () => {
    const output = await bun.file(BUN_PM_LS_GLOBAL).text()
    const specByName = new Map([
      ["pnpm", "pnpm@11"],
      ["@scope/tool", "@scope/tool"],
    ])

    expect(parseGlobals(output, specByName)).toStrictEqual({
      "@scope/tool": "0.9.0",
      "@scope/other": "0.2.4",
      "left-pad": "0.1.2",
      "pnpm@11": "11.29.0",
      tsinfra: "0.18.0",
      turbo: "2.11.13",
    })
  })

  it("should read nothing from a global folder with no packages", () => {
    expect(parseGlobals("/home/alice/.bun/install/global node_modules (0 installed)", new Map())).toStrictEqual({})
  })
})
