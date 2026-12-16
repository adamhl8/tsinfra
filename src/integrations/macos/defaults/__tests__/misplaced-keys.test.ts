import { describe, expect, it } from "bun:test"

import { formatMisplacedKey, toMisplacedKeys } from "#integrations/macos/defaults/misplaced-keys.ts"
import type { PlainDefaults } from "#integrations/macos/defaults/value.ts"

const SETTINGS = {
  "com.example": { flag: true },
  currentHost: { "com.example": { tap: 1 } },
} satisfies PlainDefaults

describe("toMisplacedKeys", () => {
  it("should find a normal key that's set only with -currentHost", () => {
    const stored = { anyHost: {}, currentHost: { "com.example": { flag: true, tap: 1 } } }

    expect(toMisplacedKeys(SETTINGS, stored)).toStrictEqual([{ domain: "com.example", key: "flag", scope: "anyHost" }])
  })

  it("should find a currentHost key that's set only without -currentHost", () => {
    const stored = { anyHost: { "com.example": { flag: true, tap: 1 } }, currentHost: {} }

    expect(toMisplacedKeys(SETTINGS, stored)).toStrictEqual([
      { domain: "com.example", key: "tap", scope: "currentHost" },
    ])
  })

  it("should not find a key set in both scopes", () => {
    const stored = { anyHost: { "com.example": { flag: true } }, currentHost: { "com.example": { flag: false } } }

    expect(toMisplacedKeys(SETTINGS, stored)).toStrictEqual([])
  })
})

describe("formatMisplacedKey", () => {
  it("should say a normal key probably belongs under currentHost", () => {
    expect(formatMisplacedKey({ domain: "com.example", key: "flag", scope: "anyHost" })).toBe(
      "'flag' in 'com.example' is set only with -currentHost, so it probably belongs under currentHost",
    )
  })

  it("should say a currentHost key probably doesn't belong under currentHost", () => {
    expect(formatMisplacedKey({ domain: "com.example", key: "tap", scope: "currentHost" })).toBe(
      "'tap' in 'com.example' is set only without -currentHost, so it probably doesn't belong under currentHost",
    )
  })
})
