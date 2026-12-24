import { describe, expect, it } from "tstyche"

import type { DirectStepRecord, FinishedStepRecord } from "#core/recorder/records/step.ts"
import type { StartedStep, StepRecorderOf } from "#core/recorder/session-recorder.ts"
import type { HandlerContext } from "#core/session/context.ts"

describe("StepRecorderOf", () => {
  it("should give a converge step the methods that record its checks and its fix", () => {
    expect<StepRecorderOf<"file">>().type.toHaveProperty("startCheck")
    expect<StepRecorderOf<"ensure">>().type.toHaveProperty("startFix")
  })

  it("should give a direct step no methods for checks", () => {
    expect<StepRecorderOf<"run">>().type.not.toHaveProperty("startCheck")
    expect<StepRecorderOf<"read">>().type.not.toHaveProperty("startCheck")
    expect<StepRecorderOf<"inspect">>().type.not.toHaveProperty("startCheck")
  })

  it("should give only a run the method that records its output", () => {
    expect<StepRecorderOf<"run">>().type.toHaveProperty("recordOutput")
    expect<StepRecorderOf<"read">>().type.not.toHaveProperty("recordOutput")
    expect<StepRecorderOf<"inspect">>().type.not.toHaveProperty("recordOutput")
    expect<StepRecorderOf<"file">>().type.not.toHaveProperty("recordOutput")
  })

  it("should give a direct step's handler a recorder with no methods for checks", () => {
    expect<HandlerContext<"run">["step"]["recorder"]>().type.not.toHaveProperty("startCheck")
  })
})

describe("StartedStep", () => {
  it("should finish a step only with a status its kind can get", () => {
    expect<StartedStep<"run">["finishStep"]>().type.toBeCallableWith("ran")
    expect<StartedStep<"run">["finishStep"]>().type.not.toBeCallableWith("changed")
    expect<StartedStep<"file">["finishStep"]>().type.not.toBeCallableWith("ran")
    expect<StartedStep<"read">["finishStep"]>().type.not.toBeCallableWith("unchanged")
  })
})

describe("FinishedStepRecord", () => {
  it("should refuse a direct step with a converge step's status", () => {
    expect<FinishedStepRecord>().type.not.toBeAssignableFrom<DirectStepRecord & { status: "waiting" }>()
    expect<FinishedStepRecord>().type.toBeAssignableFrom<DirectStepRecord & { status: "ran" }>()
  })
})
