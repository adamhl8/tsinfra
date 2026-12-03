import { describe, expect, it } from "tstyche"

import type { ChangeStatus, DriftStatus, HandlerReturn, PathStepKind, StepStatusOf } from "#core/session/step.ts"

describe("HandlerReturn", () => {
  it("should hold only a status its kind can get", () => {
    expect<HandlerReturn<"read", string>>().type.toBeAssignableFrom<{ status: "observed"; value: string }>()
    expect<HandlerReturn<"read", string>>().type.not.toBeAssignableFrom<{ status: "changed"; value: string }>()
    expect<HandlerReturn<"ensure", undefined>>().type.not.toBeAssignableFrom<{ status: "ran"; value: undefined }>()
  })
})

describe("StepStatusOf", () => {
  it("should give a kind only its cell's statuses", () => {
    expect<StepStatusOf<"read">>().type.toBe<"observed">()
    expect<StepStatusOf<"ensure">>().type.toBe<"unchanged" | "waiting" | "resume" | "changed">()
    expect<StepStatusOf<"run">>().type.toBe<"unchanged" | "resume" | "ran" | "ranAlways" | "ranFromOpenChanges">()
  })
})

describe("PathStepKind", () => {
  it("should hold only the kinds named by a path", () => {
    expect<PathStepKind>().type.toBe<"file" | "link" | "dir">()
  })
})

describe("ChangeStatus", () => {
  it("should hold only the statuses that are a change on the host", () => {
    expect<ChangeStatus>().type.toBe<"changed" | "ran" | "ranAlways" | "ranFromOpenChanges">()
  })
})

describe("DriftStatus", () => {
  it("should hold every change but one apply makes on every pass", () => {
    expect<DriftStatus>().type.toBe<"changed" | "ran" | "ranFromOpenChanges">()
  })
})
