import { describe, expect, it } from "tstyche"

import type { Host } from "#core/session.ts"
import type { ManualOptions } from "#core/session/handlers/manual/options.ts"

declare const h: Host

describe("h.manual's options", () => {
  it("should take a step with no fix", () => {
    expect(h.manual).type.toBeCallableWith("Grant access", { want: true, check: "true", prompt: "Grant access." })
  })

  it("should require prompt", () => {
    expect<ManualOptions<boolean>>().type.toHaveProperty("prompt")
    expect(h.manual).type.not.toBeCallableWith("Grant access", { want: true, check: "true", fix: "true" })
  })

  it("should not take verify", () => {
    expect<ManualOptions<boolean>>().type.not.toHaveProperty("verify")
  })

  it("should take autoVerify as a boolean or with a timeout and an interval", () => {
    expect(h.manual).type.toBeCallableWith("Grant access", {
      want: true,
      check: "true",
      prompt: "Grant access.",
      autoVerify: true,
    })
    expect(h.manual).type.toBeCallableWith("Grant access", {
      want: true,
      check: "true",
      prompt: "Grant access.",
      autoVerify: { timeout: 60_000, interval: 5000 },
    })
  })
})

describe("h.manual's fix", () => {
  it("should type the difference by an inline want", async () => {
    await h.manual("Set handlers", {
      want: { md: "com.example.Editor" },
      check: async ({ read }) => ({ md: await read("echo com.example.Editor") }),
      fix: async ({ exec }, { unmet }) => {
        expect(unmet.md).type.toBe<string | undefined>()

        await exec("true")
      },
      prompt: "Approve the prompts macOS shows.",
    })
  })
})
