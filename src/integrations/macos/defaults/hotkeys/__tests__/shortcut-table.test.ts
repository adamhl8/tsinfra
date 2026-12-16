import { describe, expect, it } from "bun:test"

import { parseShortcutTable, toHotkeyIds } from "#integrations/macos/defaults/hotkeys/shortcut-table.ts"

const toName = (label: string) => `DO_NOT_LOCALIZE: ${label}`

describe("toHotkeyIds", () => {
  it("should name nested hotkeys by their label, in ID order", () => {
    const table = [
      {
        name: toName("Spotlight"),
        elements: [
          { name: toName("Show Finder search window"), sybmolichotkey: 65 },
          { name: toName("More"), elements: [{ name: toName("Show Apps"), sybmolichotkey: 9 }] },
        ],
      },
    ]

    expect(Object.entries(toHotkeyIds(table))).toStrictEqual([
      ["showApps", "9"],
      ["showFinderSearchWindow", "65"],
    ])
  })

  it("should suffix a hotkey's slow and prefs versions", () => {
    const table = [
      { name: toName("All windows"), sybmolichotkey: 32, slow_sybmolichotkey: 34 },
      { name: toName("Decrease"), sybmolichotkey: 53, prefs_sybmolichotkey: 55 },
    ]

    expect(toHotkeyIds(table)).toStrictEqual({
      allWindows: "32",
      allWindowsSlow: "34",
      decrease: "53",
      decreasePrefs: "55",
    })
  })

  it("should split a label into words at its punctuation", () => {
    const table = [
      { name: toName("Show/Hide Trackpad Handwriting"), sybmolichotkey: 156 },
      { name: toName("Turn Presenter Overlay (large) on or off"), sybmolichotkey: 223 },
    ]

    expect(toHotkeyIds(table)).toStrictEqual({
      showHideTrackpadHandwriting: "156",
      turnPresenterOverlayLargeOnOrOff: "223",
    })
  })

  it("should refuse two hotkeys with one name", () => {
    const table = [
      { name: toName("Zoom"), sybmolichotkey: 1 },
      { name: toName("Zoom"), sybmolichotkey: 2 },
    ]

    expect(() => toHotkeyIds(table)).toThrow("Hotkeys 1 and 2 are both named 'zoom'")
  })
})

describe("parseShortcutTable", () => {
  it("should parse a table that plutil converted to JSON", () => {
    const json = JSON.stringify([
      { name: toName("Spotlight"), elements: [{ name: toName("Show Apps"), sybmolichotkey: 9 }] },
    ])

    expect(parseShortcutTable(json)).toStrictEqual([
      { name: toName("Spotlight"), elements: [{ name: toName("Show Apps"), sybmolichotkey: 9 }] },
    ])
  })

  it("should refuse an ID that isn't a number", () => {
    const json = JSON.stringify([{ name: toName("Show Apps"), sybmolichotkey: "9" }])

    expect(() => parseShortcutTable(json)).toThrow("sybmolichotkey must be a number")
  })
})
