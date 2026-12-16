import { describe, expect, it } from "bun:test"

import { pickSettings, toSkipLog, toSkippedSettings } from "#integrations/macos/power/settings.ts"

const SUPPORTED = { ac: { displaysleep: 10, sleep: 0 } }

describe("pickSettings", () => {
  it("should keep the keys the other settings have, and drop a source with none left", () => {
    const settings = { ac: { displaysleep: 5, nosuch: 1 }, battery: { sleep: 1 } }

    expect(pickSettings(settings, SUPPORTED)).toStrictEqual({ ac: { displaysleep: 5 } })
  })
})

describe("toSkippedSettings", () => {
  it("should skip a missing source's keys and an unreported key, each with its reason", () => {
    const settings = { ac: { displaysleep: 5, nosuch: 1, constructor: 1 }, battery: { sleep: 1 } }

    expect(toSkippedSettings(settings, SUPPORTED)).toStrictEqual([
      { source: "ac", key: "nosuch", reason: "unreported" },
      { source: "ac", key: "constructor", reason: "unreported" },
      { source: "battery", key: "sleep", reason: "noSource" },
    ])
  })
})

describe("toSkipLog", () => {
  it("should log a missing source as info", () => {
    expect(toSkipLog({ source: "battery", key: "sleep", reason: "noSource" })).toStrictEqual({
      logKind: "info",
      message: "This Mac has no 'battery' power source, so 'sleep' under it isn't set",
    })
  })

  it("should log an unreported key as a warning", () => {
    expect(toSkipLog({ source: "ac", key: "nosuch", reason: "unreported" })).toStrictEqual({
      logKind: "warn",
      message: "'nosuch' under 'ac' isn't a setting this Mac's pmset reports, so it isn't set",
    })
  })
})
