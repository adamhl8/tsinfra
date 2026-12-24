import { describe, expect, it } from "bun:test"
import { mkdir, rm } from "node:fs/promises"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import { attempt, messageChain } from "ts-explicit-errors"

import {
  UNREACHABLE_TARGET,
  getExitError,
  getFailedCommandOutput,
  getPreparationFailure,
  getPreparedHome,
  loadHostDefinition,
  prepareAndRunHost,
  readOpenChanges,
} from "#core/__tests__/session.ts"
import type { HostFunction } from "#core/hosts/host.ts"
import { host } from "#core/hosts/host.ts"
import type { HostMeta } from "#core/hosts/prepare/host-meta.ts"
import { toSavedStatePath } from "#core/hosts/prepare/tsinfra-directory.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import type { Host } from "#core/session.ts"

const throwBoom = () => {
  throw new Error("boom")
}

const doNothing = async () => {
  /* empty */
}

const catchFailedRead = async (h: Host) => {
  await attempt(async () => h.read("exit 1"))
}

const readTwice = async (h: Host) => {
  await h.read("echo hi")
  await h.read("exit 1")
}

const runHostA = async (fn: HostFunction) =>
  prepareAndRunHost(loadHostDefinition(host({ name: "a", target: "@local" }, fn)), "apply")

const getMessage = (failure: HostRecord["failure"]) => failure && messageChain(failure.error)

/** Runs a host 'a' with `fn` and returns its failure's message chain, if any. */
const runAndGetMessage = async (fn: HostFunction) => getMessage((await runHostA(fn)).failure)

describe("runHost", () => {
  it("should fail before the script runs when the host can't run commands", async () => {
    const hostRecord = await prepareAndRunHost(
      loadHostDefinition(host({ name: "a", target: UNREACHABLE_TARGET }, throwBoom)),
      "apply",
    )

    expect(hostRecord).toMatchObject({
      name: "a",
      target: UNREACHABLE_TARGET,
      entries: [],
      failure: { kind: "preparation", hints: [] },
    })
    expect(messageChain(getPreparationFailure(hostRecord))).toBe(
      "failed to read the ssh config for 'unreachable host' -> exited with code 255",
    )
    expect(getFailedCommandOutput(hostRecord.failure?.error)?.stderr).toContain("hostname contains invalid characters")
  })

  it("should report no failure when the host succeeds", async () => {
    expect(await runAndGetMessage(doNothing)).toBeUndefined()
  })

  it("should return the records of the steps that ran, even when the host fails", async () => {
    const hostRecord = await runHostA(readTwice)

    expect(hostRecord).toMatchObject({
      entries: [{ name: "echo hi" }],
      failure: { kind: "step", stepRecord: { name: "exit 1" } },
    })
    expect(getMessage(hostRecord.failure)).toBe("failed to read 'exit 1' -> exited with code 1")
  })

  it("should report the error when the host function throws, as the host function's failure", async () => {
    const { failure } = await runHostA(throwBoom)

    expect(failure).toMatchObject({ kind: "host fn" })
    expect(getMessage(failure)).toBe("boom")
  })

  it("should pass the host's name to its function, with no sudo password on a host that leaves sudo off", async () => {
    const metas: HostMeta[] = []
    // oxlint-disable-next-line typescript/require-await - a `HostFunction` must return a promise
    const recordMeta = async (h: Host) => void metas.push(h.meta)

    await runHostA(recordMeta)

    expect(metas.map(({ name, sudoPassword }) => [name, sudoPassword])).toStrictEqual([["a", undefined]])
  })

  it("should stop the host function at a failed call", async () => {
    const steps: string[] = []
    const readThenRecord = async (h: Host) => {
      await h.read("exit 1")
      steps.push("after the read")
    }

    expect(await runAndGetMessage(readThenRecord)).toBe("failed to read 'exit 1' -> exited with code 1")
    expect(steps).toStrictEqual([])
  })

  it("should report a failed call even when the host function catches it", async () => {
    expect(await runAndGetMessage(catchFailedRead)).toBe("failed to read 'exit 1' -> exited with code 1")
  })

  it("should close every open change after a clean apply", async () => {
    const marker = path.join(await makeTempDir(), "made")
    const loadedHost = loadHostDefinition(
      host({ name: "a", target: "@local" }, async (h) => {
        const madeMarker = await h.ensure("Make marker", {
          want: true,
          check: `test -f '${marker}'`,
          fix: `touch '${marker}'`,
        })
        await h.run("Restart", { after: [madeMarker], command: "true" })
      }),
    )

    const hostRecord = await prepareAndRunHost(loadedHost, "apply")

    expect(hostRecord.failure).toBeUndefined()
    expect(await readOpenChanges({ home: await getPreparedHome(loadedHost) })).toBeUndefined()
  })

  it("should fail the host as saved state when its open changes can't be closed after a clean apply", async () => {
    const marker = path.join(await makeTempDir(), "made")
    let savedStatePath = ""
    // Open a change, then put a directory where the saved state file is, so closing the changes can't delete it.
    const loadedHost = loadHostDefinition(
      host({ name: "a", target: "@local" }, async (h) => {
        await h.ensure("Make marker", { want: true, check: `test -f '${marker}'`, fix: `touch '${marker}'` })
        await rm(savedStatePath)
        await mkdir(savedStatePath)
      }),
    )
    savedStatePath = toSavedStatePath(await getPreparedHome(loadedHost), "a")

    const hostRecord = await prepareAndRunHost(loadedHost, "apply")

    expect(hostRecord.failure?.kind).toBe("saved state")
    expect(getMessage(hostRecord.failure)).toBe(
      `failed to delete the saved state in '${savedStatePath}' -> exited with code 1`,
    )

    const exitError = getExitError(hostRecord.failure?.error)

    expect(exitError?.label).toBe("saved state delete")
    expect(exitError?.output.stderr).toContain(savedStatePath)
  })
})
