import { describe, expect, it } from "tstyche"

import type { Host } from "#core/session.ts"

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
