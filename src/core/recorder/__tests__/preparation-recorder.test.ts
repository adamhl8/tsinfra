import { describe, expect, it } from "bun:test"

import { createPreparationRecorder } from "#core/recorder/preparation-recorder.ts"
import { createHostRecord } from "#core/recorder/records/host.ts"

describe("PreparationRecorder.recordWarning", () => {
  it("should record a host warning each time it's found", () => {
    const hostRecord = createHostRecord("a", "@local")
    const preparationRecorder = createPreparationRecorder(hostRecord, { sudo: false })
    preparationRecorder.recordWarning({ kind: "unknownFact", fact: "arch", value: "armv7l" })
    preparationRecorder.recordWarning({ kind: "unknownFact", fact: "arch", value: "armv7l" })

    expect(hostRecord.warnings).toStrictEqual([
      { kind: "unknownFact", fact: "arch", value: "armv7l" },
      { kind: "unknownFact", fact: "arch", value: "armv7l" },
    ])
  })
})
