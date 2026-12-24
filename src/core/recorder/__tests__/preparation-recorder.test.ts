import { describe, expect, it } from "bun:test"

import { err } from "ts-explicit-errors"

import { loadTestHost } from "#core/__tests__/session.ts"
import type { FailureHint } from "#core/recorder/failure-hints.ts"
import { createPreparationRecorder } from "#core/recorder/preparation-recorder.ts"
import { createHostRecord } from "#core/recorder/records/host.ts"
import { LOCAL_TARGET } from "#core/transport.ts"
import { CommandExitError } from "#core/transport/command-exit-error.ts"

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

describe("PreparationRecorder.recordFailure", () => {
  it.each<[string, FailureHint[]]>([
    ["Host key verification failed.\r\n", [{ kind: "unknownHostKey", target: "a.lan" }]],
    ["@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\r\n", [{ kind: "changedHostKey" }]],
    ["ssh: connect to host a.lan port 22: Connection refused\r\n", []],
  ])("should find the hints for a failed ssh connection in ssh's stderr %j", async (stderr, hints) => {
    const hostRecord = createHostRecord("a", "a.lan")
    const preparationRecorder = createPreparationRecorder(hostRecord, loadTestHost("a.lan").options)
    const connectionError = err(
      "failed to run the command over ssh",
      new CommandExitError({ stdout: "", stderr, exitCode: 255 }, "ssh connection"),
    )
    // oxlint-disable-next-line typescript/require-await - a `Transport` must return a promise
    await preparationRecorder.getShell(async () => connectionError).exec("true")
    preparationRecorder.recordFailure(connectionError)

    expect(hostRecord.failure?.hints).toStrictEqual(hints)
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
