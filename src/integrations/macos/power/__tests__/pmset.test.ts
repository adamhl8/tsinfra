import { describe, expect, it } from "bun:test"
import path from "node:path"

import bun from "bun"

import { parsePmset } from "#integrations/macos/power/pmset.ts"

const PMSET_CUSTOM = path.join(import.meta.dir, "fixtures/pmset-custom.txt")

describe("parsePmset", () => {
  it("should read each power source's numeric settings from a MacBook's pmset", async () => {
    const settings = parsePmset(await bun.file(PMSET_CUSTOM).text())

    expect(settings.ac).toMatchObject({ displaysleep: 10, sleep: 0, powermode: 2 })
    expect(settings.battery).toMatchObject({ displaysleep: 2, sleep: 1, lessbright: 1 })
  })

  it("should leave out a line whose label isn't a key, and a setting that isn't a number", async () => {
    const settings = parsePmset(await bun.file(PMSET_CUSTOM).text())

    expect(Object.keys(settings.ac ?? {})).not.toContainAnyValues(["Sleep", "hibernatefile"])
  })

  it("should read only AC on a Mac without a battery", () => {
    expect(parsePmset("AC Power:\n Sleep On Power Button 1\n displaysleep         10\n")).toStrictEqual({
      ac: { displaysleep: 10 },
    })
  })
})
