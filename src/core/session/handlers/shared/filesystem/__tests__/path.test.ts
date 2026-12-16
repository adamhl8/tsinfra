import { describe, expect, it } from "bun:test"

import { toHome } from "#core/__tests__/session.ts"
import { resolvePath } from "#core/session/handlers/shared/filesystem/path.ts"

const HOME = toHome("/home/adam")

describe("resolvePath", () => {
  it.each([
    ["~/.config/fish", "/home/adam/.config/fish"],
    ["~", "/home/adam"],
    ["~/", "/home/adam"],
    ["/etc/app.conf", "/etc/app.conf"],
    ["/etc//app/./app.conf", "/etc/app/app.conf"],
    ["/etc/app/", "/etc/app"],
    ["/", "/"],
  ])("should resolve '%s' to '%s'", (writtenPath, resolvedPath) => {
    expect(resolvePath(writtenPath, HOME)).toBe(resolvedPath)
  })

  it("should resolve ~/ against a home of /", () => {
    expect([resolvePath("~/x", toHome("/")), resolvePath("~", toHome("/"))]).toStrictEqual(["/x", "/"])
  })

  it.each([
    ["~bob/x", "~bob/x"],
    ["app.conf", "app.conf"],
  ])("should leave '%s' relative", (writtenPath, resolvedPath) => {
    expect(resolvePath(writtenPath, HOME)).toBe(resolvedPath)
  })

  it("should resolve a '..' segment as text", () => {
    expect(resolvePath("/etc/x/../app.conf", HOME)).toBe("/etc/app.conf")
  })
})
