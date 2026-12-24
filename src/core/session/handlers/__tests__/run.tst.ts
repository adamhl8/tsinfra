import { describe, expect, it } from "tstyche"

import type { Host } from "#core/session.ts"
import type { RunFunction } from "#core/session/handlers/run/command.ts"
import type { InspectResult } from "#core/session/handlers/shared/tool-call.ts"
import type { ChangeTools } from "#core/session/handlers/tools.ts"

declare const h: Host

describe("h.run's options", () => {
  it("should take a command with env", () => {
    expect(h.run).type.toBeCallableWith("Restart", { after: "always", command: "true", env: { A: "1" } })
  })

  it("should take a prompt", () => {
    expect(h.run).type.toBeCallableWith("Log out", { after: "always", prompt: "Log out and back in." })
  })

  it("should not take both a command and a prompt", () => {
    expect(h.run).type.not.toBeCallableWith("Log out", { after: "always", command: "true", prompt: "Log out." })
  })

  it("should require a command or a prompt", () => {
    expect(h.run).type.not.toBeCallableWith("Log out", { after: "always" })
  })

  it("should not take env or secretEnv with a prompt", () => {
    expect(h.run).type.not.toBeCallableWith("Log out", { after: "always", prompt: "Log out.", env: { A: "1" } })
    expect(h.run).type.not.toBeCallableWith("Log out", { after: "always", prompt: "Log out.", secretEnv: { A: "1" } })
  })
})

describe("a run function's return", () => {
  it("should take a string", () => {
    expect<RunFunction>().type.toBeAssignableFrom<(tools: ChangeTools) => Promise<string>>()
  })

  it("should take nothing", () => {
    expect<RunFunction>().type.toBeAssignableFrom<(tools: ChangeTools) => Promise<void>>()
  })

  it("should take a string only sometimes", () => {
    expect<RunFunction>().type.toBeAssignableFrom<(tools: ChangeTools) => Promise<string | undefined>>()
  })

  it("should not take anything else", () => {
    expect<RunFunction>().type.not.toBeAssignableFrom<(tools: ChangeTools) => Promise<number>>()
    expect<RunFunction>().type.not.toBeAssignableFrom<(tools: ChangeTools) => Promise<null>>()
    expect<RunFunction>().type.not.toBeAssignableFrom<(tools: ChangeTools) => Promise<string[]>>()
    expect<RunFunction>().type.not.toBeAssignableFrom<(tools: ChangeTools) => Promise<InspectResult>>()
  })
})
