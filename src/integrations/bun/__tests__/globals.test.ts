import { describe, expect, it } from "bun:test"
import path from "node:path"

import bun from "bun"

import { parseGlobals, toMovedPackageLines } from "#integrations/bun/globals.ts"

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

describe("toMovedPackageLines", () => {
  it("should keep only the lines of packages that moved from colored output, which marks them with an arrow", () => {
    const output = [
      "\u001B[0m\u001B[1mbun update \u001B[0m\u001B[2mv1.4.5 (826ef2a6f)\u001B[0m",
      "",
      "\u001B[0m\u001B[36m\u2191\u001B[0m \u001B[1mcowsay\u001B[0m \u001B[2m1.5.0 \u2192\u001B[0m \u001B[1m\u001B[36m1.6.0\u001B[0m",
      "",
      "\u001B[32m1\u001B[0m package\u001B[0m installed \u001B[0m\u001B[2m[\u001B[1m87.00ms\u001B[0m\u001B[2m]\u001B[0m",
    ].join("\n")

    expect(toMovedPackageLines(output)).toBe("\u2191 cowsay 1.5.0 \u2192 1.6.0")
  })
})
