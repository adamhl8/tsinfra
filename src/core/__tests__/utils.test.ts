import { describe, expect, it } from "bun:test"

import { pushDistinct, quoteShellArg } from "#core/utils.ts"

describe("quoteShellArg", () => {
  it(String.raw`should wrap text in single quotes, and write each single quote as '\''`, () => {
    expect(quoteShellArg("/srv/it's here")).toBe(String.raw`'/srv/it'\''s here'`)
  })
})

describe("pushDistinct", () => {
  it("should push a value only when the list holds no deep-equal value", () => {
    const list = [{ path: "/a", names: ["x"] }]
    pushDistinct(list, { path: "/a", names: ["x"] })
    pushDistinct(list, { path: "/a", names: ["y"] })

    expect(list).toStrictEqual([
      { path: "/a", names: ["x"] },
      { path: "/a", names: ["y"] },
    ])
  })
})
