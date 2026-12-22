import { describe, expect, it } from "bun:test"

import { loadTestHost } from "#core/__tests__/session.ts"
import { createPreparationRecorder } from "#core/recorder/preparation-recorder.ts"
import { createHostRecord } from "#core/recorder/records/host.ts"
import { LOCAL_TARGET } from "#core/transport.ts"

/** Starts recording a host that sets `hostOptions`, and returns the options on its record. */
const recordHostOptions = (hostOptions: Parameters<typeof loadTestHost>[1]) => {
  const hostRecord = createHostRecord("a", LOCAL_TARGET)
  createPreparationRecorder(hostRecord, loadTestHost(LOCAL_TARGET, hostOptions).options)
  return hostRecord.options
}

describe("createPreparationRecorder", () => {
  it("should record the options the host set, as its script wrote them", () => {
    const hostOptions = { sudo: true, env: { EDITOR: "vim" }, path: ["~/.bun/bin", "/opt/go/bin"] }

    expect(recordHostOptions(hostOptions)).toStrictEqual(hostOptions)
  })

  it("should record no options for a host that sets none, or only defaults", () => {
    expect([recordHostOptions({}), recordHostOptions({ sudo: false, env: {}, secretEnv: {}, path: [] })]).toStrictEqual(
      [{}, {}],
    )
  })

  it("should mask the sudo password and each secretEnv value, wherever an option holds one", () => {
    expect(
      recordHostOptions({
        sudo: { password: "hunter2" },
        env: { DATABASE_URL: "postgres://app:s3cret@db", NOTE: "sudo takes hunter2" },
        secretEnv: { DATABASE_PASSWORD: "s3cret" },
      }),
    ).toStrictEqual({
      sudo: { password: "[MASKED]" },
      env: { DATABASE_URL: "postgres://app:[MASKED]@db", NOTE: "sudo takes [MASKED]" },
      secretEnv: { DATABASE_PASSWORD: "[MASKED]" },
    })
  })
})

describe("PreparationRecorder.recordWarning", () => {
  it("should record a host warning each time it's found", () => {
    const hostRecord = createHostRecord("a", "@local")
    const preparationRecorder = createPreparationRecorder(hostRecord, loadTestHost().options)
    preparationRecorder.recordWarning({ kind: "unknownFact", fact: "arch", value: "armv7l" })
    preparationRecorder.recordWarning({ kind: "unknownFact", fact: "arch", value: "armv7l" })

    expect(hostRecord.warnings).toStrictEqual([
      { kind: "unknownFact", fact: "arch", value: "armv7l" },
      { kind: "unknownFact", fact: "arch", value: "armv7l" },
    ])
  })
})
