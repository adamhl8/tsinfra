import { describe, expect, it } from "bun:test"
import path from "node:path"

import bun from "bun"

import {
  parseBrewfile,
  parseOrphans,
  toAppLabels,
  toBrewfile,
  toSkippedEntries,
  unionEntries,
} from "#integrations/brew/entries.ts"

// Output in the format brew prints, with packages of its own rather than a real Mac's.
const BREW_BUNDLE_DUMP = path.join(import.meta.dir, "fixtures/brew-bundle-dump.txt")
const BREW_AUTOREMOVE_DRY_RUN = path.join(import.meta.dir, "fixtures/brew-autoremove-dry-run.txt")

describe("toBrewfile", () => {
  it("should list each entry type in order, with each tap trusted", () => {
    const packages = {
      uv: ["ruff"],
      mas: { Xcode: "497799835" },
      casks: ["firefox"],
      brews: ["git"],
      taps: ["user/tap"],
    }

    expect(toBrewfile(packages)).toBe(
      'tap "user/tap", trusted: true\nbrew "git"\ncask "firefox"\nmas "Xcode", id: 497799835\nuv "ruff"\n',
    )
  })
})

describe("parseBrewfile", () => {
  it("should read each entry type, including one the packages can't list, and skip the description lines", async () => {
    const dump = await bun.file(BREW_BUNDLE_DUMP).text()

    expect(parseBrewfile(dump, new Map())).toStrictEqual({
      tap: new Set(["user/tap"]),
      brew: new Set(["git", "user/tap/tool"]),
      cask: new Set(["firefox"]),
      mas: new Set(["Xcode (497799835)"]),
      uv: new Set(["ruff"]),
      vscode: new Set(["ms-python.python"]),
    })
  })

  it("should label a wanted App Store app by its ID, so another name still matches", async () => {
    const dump = await bun.file(BREW_BUNDLE_DUMP).text()

    expect(parseBrewfile(dump, toAppLabels({ "Xcode-beta": "497799835" }))["mas"]).toStrictEqual(
      new Set(["Xcode-beta (497799835)"]),
    )
  })

  it("should give every listed entry type a set when nothing is installed", () => {
    const empty = new Set<string>()

    expect(parseBrewfile("", new Map())).toStrictEqual({ tap: empty, brew: empty, cask: empty, mas: empty, uv: empty })
  })
})

describe("parseOrphans", () => {
  it("should read the formulae under the header", async () => {
    const output = await bun.file(BREW_AUTOREMOVE_DRY_RUN).text()

    expect(parseOrphans(output)).toStrictEqual(new Set(["libfoo", "libbar"]))
  })

  it("should read none from empty output", () => {
    expect(parseOrphans("")).toStrictEqual(new Set())
  })
})

describe("toSkippedEntries", () => {
  it("should keep only the listed packages brew bundle skips, and an App Store app by its name or its ID", () => {
    const packages = {
      taps: ["user/tap", "other/tap"],
      brews: ["git", "jq"],
      casks: ["firefox", "zed"],
      mas: { Xcode: "497799835", Pages: "409201541", Keynote: "409183694" },
    }
    const skipLists = { tap: ["other/tap"], brew: ["jq", "wget"], cask: ["zed"], mas: ["Xcode", "409201541"] }

    expect(toSkippedEntries(packages, skipLists)).toStrictEqual({
      tap: new Set(["other/tap"]),
      brew: new Set(["jq"]),
      cask: new Set(["zed"]),
      mas: new Set(["Xcode (497799835)", "Pages (409201541)"]),
    })
  })
})

describe("unionEntries", () => {
  it("should merge each entry type's names, and keep a type only one of them has", () => {
    const installed = { brew: new Set(["git"]), vscode: new Set(["ms-python.python"]) }
    const orphans = { brew: new Set(["libfoo"]) }

    expect(unionEntries([installed, orphans])).toStrictEqual({
      brew: new Set(["git", "libfoo"]),
      vscode: new Set(["ms-python.python"]),
    })
  })
})
