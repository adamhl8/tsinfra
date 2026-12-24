import { describe, expect, it } from "bun:test"
import { mkdir, rm } from "node:fs/promises"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import { attempt, isErr, messageChain } from "ts-explicit-errors"

import { createSession, getExitError, loadTestHost, prepareSession, readOpenChanges } from "#core/__tests__/session.ts"
import type { HomeDirectory } from "#core/hosts/prepare/host-details/facts/home.ts"
import { toSavedStatePath } from "#core/hosts/prepare/tsinfra-directory.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { EnsureOptions } from "#core/session/handlers/ensure/options.ts"

/** Returns an `ensure` that makes `marker`, so it changes the first time it runs. */
const makeMarker = (marker: string): EnsureOptions<boolean> => ({
  want: true,
  check: `test -f '${marker}'`,
  fix: `touch '${marker}'`,
})

const LOG_OUT_PROMPT = "Log out and back in."
const CANT_PROMPT_MESSAGE = "can't prompt, because stdin or stderr isn't a terminal"

const createMarkerPath = async () => path.join(await makeTempDir(), "made")

/** Loads a test host, and returns it with an `ensure` that changes the first time it runs on it. */
const loadHostWithMarker = async () => ({ loadedHost: loadTestHost(), marker: makeMarker(await createMarkerPath()) })

/** Returns the status the step named `stepName` finished with, or nothing when it didn't finish. */
const getStatus = ({ hostRecord }: { hostRecord: HostRecord }, stepName: string) =>
  getFinishedStepRecords(hostRecord).find(({ name }) => name === stepName)?.status

/** Runs `step` and returns what it failed with, as its message chain, or `succeeded`. */
const getStepFailure = async (step: () => Promise<unknown>) => {
  const stepResult = await attempt(step)
  return isErr(stepResult) ? messageChain(stepResult) : "succeeded"
}

/** Puts a file where the test host's state directory goes, so a write's `mkdir -p` fails, and returns the file's path. */
const breakStateDirectory = async (home: HomeDirectory) => {
  const savedStatePath = toSavedStatePath(home, "a")
  const stateDirectory = path.dirname(savedStatePath)
  await mkdir(path.dirname(stateDirectory), { recursive: true })
  await bun.write(stateDirectory, "")
  return savedStatePath
}

describe("open changes in apply", () => {
  it("should write nothing in plan", async () => {
    const hostSession = await createSession("plan")
    const marker = await hostSession.host.ensure("Make marker", makeMarker(await createMarkerPath()))
    await hostSession.host.run("Restart", { after: [marker], command: "true" })

    expect(await readOpenChanges(hostSession)).toBeUndefined()
  })

  it("should open a change before a fix, and record a run that follows it", async () => {
    const hostSession = await createSession("apply")
    const marker = await hostSession.host.ensure("Make marker", makeMarker(await createMarkerPath()))
    await hostSession.host.run("Restart", { after: [marker], command: "true" })

    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Make marker": ["Restart"], Restart: [] })
  })

  it("should leave a failed run open, and off the steps it follows", async () => {
    const hostSession = await createSession("apply")
    const marker = await hostSession.host.ensure("Make marker", makeMarker(await createMarkerPath()))
    await getStepFailure(async () => hostSession.host.run("Restart", { after: [marker], command: "exit 1" }))

    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Make marker": [], Restart: [] })
  })

  it("should leave a prompt run that can't prompt open, and off the steps it follows", async () => {
    const hostSession = await createSession("apply")
    const marker = await hostSession.host.ensure("Make marker", makeMarker(await createMarkerPath()))
    await getStepFailure(async () => hostSession.host.run("Log out", { after: [marker], prompt: LOG_OUT_PROMPT }))

    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Make marker": [], "Log out": [] })
  })

  it("should open a change with verify off", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.ensure("Make marker", { ...makeMarker(await createMarkerPath()), verify: false })

    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Make marker": [] })
  })

  it("should open an always run's change, and record it on no other step", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.ensure("Make marker", makeMarker(await createMarkerPath()))
    await hostSession.host.run("Prune", { after: "always", command: "true" })

    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Make marker": [], Prune: [] })
  })

  it("should open a file's and a link's change by their paths", async () => {
    const directory = await makeTempDir()
    const filePath = path.join(directory, "app.conf")
    const linkPath = path.join(directory, "app.link")
    const hostSession = await createSession("apply")
    await hostSession.host.file(filePath, "a\n")
    await hostSession.host.link(linkPath, filePath)

    expect(await readOpenChanges(hostSession)).toStrictEqual({ [filePath]: [], [linkPath]: [] })
  })

  it("should fail a step before its fix when its change can't open", async () => {
    const markerPath = await createMarkerPath()
    const hostSession = await createSession("apply")
    const savedStatePath = await breakStateDirectory(hostSession.home)

    expect(
      await getStepFailure(async () => hostSession.host.ensure("Make marker", makeMarker(markerPath))),
    ).toStartWith(`failed to write the saved state to '${savedStatePath}' -> `)
    expect(await bun.file(markerPath).exists()).toBe(false)
  })

  it("should fail a run before its command when its change can't open", async () => {
    const markerPath = await createMarkerPath()
    const hostSession = await createSession("apply")
    const savedStatePath = await breakStateDirectory(hostSession.home)

    expect(
      await getStepFailure(async () =>
        hostSession.host.run("Restart", { after: "always", command: `touch '${markerPath}'` }),
      ),
    ).toStartWith(`failed to write the saved state to '${savedStatePath}' -> `)
    expect(await bun.file(markerPath).exists()).toBe(false)
  })

  it("should fail a run after its command when recording it fails, with the failed write's output", async () => {
    const commandMarkerPath = await createMarkerPath()
    const hostSession = await createSession("apply")
    const marker = await hostSession.host.ensure("Make marker", makeMarker(await createMarkerPath()))
    const savedStatePath = toSavedStatePath(hostSession.home, "a")
    const stateDirectory = path.dirname(savedStatePath)
    // Break the state directory from inside the run's command, after its own change opened, so only the record fails.
    const breakThenMark = `echo from-the-run >&2 && rm -rf '${stateDirectory}' && touch '${stateDirectory}' '${commandMarkerPath}'`

    expect(
      await getStepFailure(async () => hostSession.host.run("Restart", { after: [marker], command: breakThenMark })),
    ).toStartWith(`failed to write the saved state to '${savedStatePath}' -> `)
    expect(await bun.file(commandMarkerPath).exists()).toBe(true)

    const exitError = getExitError(hostSession.hostRecord.failure?.error)

    expect(exitError?.label).toBe("saved state write")
    // Check only the command's name, because some versions of `mkdir` leave the path out of the error.
    expect(exitError?.output.stderr).toStartWith("mkdir: ")
    expect(exitError?.output.stderr).not.toContain("from-the-run")
  })
})

describe("changes still open from an earlier apply", () => {
  it.each(["apply", "plan"] as const)(
    "should make an in-sync step resume, and read it as changed in %s",
    async (mode) => {
      const loadedHost = loadTestHost()
      const marker = makeMarker(await createMarkerPath())
      await (await prepareSession(loadedHost, "apply")).host.ensure("Make marker", marker)
      const hostSession = await prepareSession(loadedHost, mode)

      expect(await hostSession.host.ensure("Make marker", marker)).toStrictEqual({
        name: "Make marker",
        kind: "ensure",
        changed: true,
      })
      expect(getFinishedStepRecords(hostSession.hostRecord)).toMatchObject([{ name: "Make marker", status: "resume" }])
    },
  )

  it("should make a run that didn't trigger resume, and read it as changed", async () => {
    const loadedHost = loadTestHost()
    const marker = makeMarker(await createMarkerPath())
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Reload", { after: "always", command: "true" })
    const hostSession = await prepareSession(loadedHost, "apply")
    const inSync = await hostSession.host.ensure("Make marker", { ...marker, want: false })

    expect(await hostSession.host.run("Reload", { after: [inSync], command: "exit 1" })).toStrictEqual({
      name: "Reload",
      kind: "run",
      changed: true,
    })
    expect(getStatus(hostSession, "Reload")).toBe("resume")
  })

  it("should not make a step that needs one wait in plan", async () => {
    const loadedHost = loadTestHost()
    const marker = makeMarker(await createMarkerPath())
    await (await prepareSession(loadedHost, "apply")).host.ensure("Make marker", marker)
    const hostSession = await prepareSession(loadedHost, "plan")
    const madeMarker = await hostSession.host.ensure("Make marker", marker)
    await hostSession.host.ensure("Check marker", { want: true, check: "true", fix: "true", needs: [madeMarker] })

    expect(getFinishedStepRecords(hostSession.hostRecord)[1]).toMatchObject({ status: "unchanged", waitingOn: [] })
  })

  it("should leave a step that isn't open unchanged", async () => {
    const markerPath = await createMarkerPath()
    await bun.write(markerPath, "")
    const hostSession = await createSession("apply")

    expect(await hostSession.host.ensure("Make marker", makeMarker(markerPath))).toMatchObject({ changed: false })
    expect(getStatus(hostSession, "Make marker")).toBe("unchanged")
  })

  it("should make a step that changes again changed, not resume", async () => {
    const loadedHost = loadTestHost()
    const markerPath = await createMarkerPath()
    await (await prepareSession(loadedHost, "apply")).host.ensure("Make marker", makeMarker(markerPath))
    await rm(markerPath)
    const hostSession = await prepareSession(loadedHost, "apply")

    expect(await hostSession.host.ensure("Make marker", makeMarker(markerPath))).toMatchObject({ changed: true })
    expect(getStatus(hostSession, "Make marker")).toBe("changed")
  })
})

describe("runs triggered by open changes", () => {
  it("should mark a run ran when a step changed in this pass, though another's change is still open", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    await (await prepareSession(loadedHost, "apply")).host.ensure("Make marker", marker)
    const hostSession = await prepareSession(loadedHost, "apply")
    const madeMarker = await hostSession.host.ensure("Make marker", marker)
    const madeOther = await hostSession.host.ensure("Make other", makeMarker(await createMarkerPath()))
    await hostSession.host.run("Restart", { after: [madeMarker, madeOther], command: "true" })

    expect(getStatus(hostSession, "Restart")).toBe("ran")
  })

  it("should mark a run after an always run ranAlways, though an earlier apply never reached it", async () => {
    const loadedHost = loadTestHost()
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Prune", { after: "always", command: "true" })

    expect(await readOpenChanges(firstApply)).toStrictEqual({ Prune: [] })

    const hostSession = await prepareSession(loadedHost, "apply")
    const prune = await hostSession.host.run("Prune", { after: "always", command: "true" })
    await hostSession.host.run("Restart", { after: [prune], command: "true" })

    expect(getStatus(hostSession, "Restart")).toBe("ranAlways")
  })

  it("should trigger a run that failed in an earlier apply", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const firstApply = await prepareSession(loadedHost, "apply")
    const firstMarker = await firstApply.host.ensure("Make marker", marker)
    await getStepFailure(async () => firstApply.host.run("Restart", { after: [firstMarker], command: "exit 1" }))
    const hostSession = await prepareSession(loadedHost, "apply")
    await hostSession.host.run("Restart", {
      after: [await hostSession.host.ensure("Make marker", marker)],
      command: "true",
    })

    expect(getStatus(hostSession, "Restart")).toBe("ranFromOpenChanges")
    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Make marker": ["Restart"], Restart: [] })
  })

  it("should show a prompt run that couldn't prompt in an earlier apply as triggered in plan, with its prompt", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const firstApply = await prepareSession(loadedHost, "apply")
    const firstMarker = await firstApply.host.ensure("Make marker", marker)
    await getStepFailure(async () => firstApply.host.run("Log out", { after: [firstMarker], prompt: LOG_OUT_PROMPT }))
    const hostSession = await prepareSession(loadedHost, "plan")
    await hostSession.host.run("Log out", {
      after: [await hostSession.host.ensure("Make marker", marker)],
      prompt: LOG_OUT_PROMPT,
    })

    expect(getFinishedStepRecords(hostSession.hostRecord).find(({ name }) => name === "Log out")).toMatchObject({
      status: "ranFromOpenChanges",
      prompt: { text: LOG_OUT_PROMPT, when: "willPrompt" },
    })
  })

  it("should prompt again for a prompt run that couldn't prompt in an earlier apply", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const firstApply = await prepareSession(loadedHost, "apply")
    const firstMarker = await firstApply.host.ensure("Make marker", marker)
    await getStepFailure(async () => firstApply.host.run("Log out", { after: [firstMarker], prompt: LOG_OUT_PROMPT }))
    const hostSession = await prepareSession(loadedHost, "apply")
    const madeMarker = await hostSession.host.ensure("Make marker", marker)

    expect(
      await getStepFailure(async () =>
        hostSession.host.run("Log out", { after: [madeMarker], prompt: LOG_OUT_PROMPT }),
      ),
    ).toBe(CANT_PROMPT_MESSAGE)
  })

  it("should prompt again for a prompt run after a run that ran, without running its command again", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const ranFile = await createMarkerPath()
    const applyOnce = async () => {
      const hostSession = await prepareSession(loadedHost, "apply")
      const reload = await hostSession.host.run("Reload", {
        after: [await hostSession.host.ensure("Make marker", marker)],
        command: `echo ran >> '${ranFile}'`,
      })
      const failure = await getStepFailure(async () =>
        hostSession.host.run("Log out", { after: [reload], prompt: LOG_OUT_PROMPT }),
      )
      return { hostSession, failure }
    }
    await applyOnce()
    const { hostSession, failure } = await applyOnce()

    expect(getStatus(hostSession, "Reload")).toBe("resume")
    expect(failure).toBe(CANT_PROMPT_MESSAGE)
    expect(await bun.file(ranFile).text()).toBe("ran\n")
  })

  it("should trigger a run an earlier apply never reached", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    await (await prepareSession(loadedHost, "apply")).host.ensure("Make marker", marker)
    const hostSession = await prepareSession(loadedHost, "apply")
    await hostSession.host.run("Restart", {
      after: [await hostSession.host.ensure("Make marker", marker)],
      command: "true",
    })

    expect(getStatus(hostSession, "Restart")).toBe("ranFromOpenChanges")
  })

  it("should not trigger a run the open change already lists", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Restart", {
      after: [await firstApply.host.ensure("Make marker", marker)],
      command: "true",
    })
    const hostSession = await prepareSession(loadedHost, "apply")
    await hostSession.host.run("Restart", {
      after: [await hostSession.host.ensure("Make marker", marker)],
      command: "true",
    })

    expect(getStatus(hostSession, "Restart")).toBe("resume")
  })

  it("should trigger only the run an earlier apply didn't reach, of two after one step", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Reload", {
      after: [await firstApply.host.ensure("Make marker", marker)],
      command: "true",
    })
    const hostSession = await prepareSession(loadedHost, "apply")
    const madeMarker = await hostSession.host.ensure("Make marker", marker)
    await hostSession.host.run("Reload", { after: [madeMarker], command: "true" })
    await hostSession.host.run("Restart", { after: [madeMarker], command: "true" })

    expect([getStatus(hostSession, "Reload"), getStatus(hostSession, "Restart")]).toStrictEqual([
      "resume",
      "ranFromOpenChanges",
    ])
  })

  it("should trigger a run after a run an earlier apply ran", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Reload", {
      after: [await firstApply.host.ensure("Make marker", marker)],
      command: "true",
    })
    const hostSession = await prepareSession(loadedHost, "apply")
    const reload = await hostSession.host.run("Reload", {
      after: [await hostSession.host.ensure("Make marker", marker)],
      command: "true",
    })
    await hostSession.host.run("Restart", { after: [reload], command: "true" })

    expect([getStatus(hostSession, "Reload"), getStatus(hostSession, "Restart")]).toStrictEqual([
      "resume",
      "ranFromOpenChanges",
    ])
  })

  it("should trigger a run again when its step changes again", async () => {
    const loadedHost = loadTestHost()
    const markerPath = await createMarkerPath()
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Restart", {
      after: [await firstApply.host.ensure("Make marker", makeMarker(markerPath))],
      command: "true",
    })
    await rm(markerPath)
    const hostSession = await prepareSession(loadedHost, "apply")
    await hostSession.host.run("Restart", {
      after: [await hostSession.host.ensure("Make marker", makeMarker(markerPath))],
      command: "true",
    })

    expect(getStatus(hostSession, "Restart")).toBe("ran")
  })

  it("should show a run an open change triggers in plan, without writing", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    await (await prepareSession(loadedHost, "apply")).host.ensure("Make marker", marker)
    const hostSession = await prepareSession(loadedHost, "plan")
    await hostSession.host.run("Restart", {
      after: [await hostSession.host.ensure("Make marker", marker)],
      command: "true",
    })

    expect(getStatus(hostSession, "Restart")).toBe("ranFromOpenChanges")
    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Make marker": [] })
  })

  it("should not show a run the open change already lists in plan", async () => {
    const { loadedHost, marker } = await loadHostWithMarker()
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Restart", {
      after: [await firstApply.host.ensure("Make marker", marker)],
      command: "true",
    })
    const hostSession = await prepareSession(loadedHost, "plan")
    await hostSession.host.run("Restart", {
      after: [await hostSession.host.ensure("Make marker", marker)],
      command: "true",
    })

    expect(getStatus(hostSession, "Restart")).toBe("resume")
  })

  it("should show a run in plan when its step drifts again, though the open change lists it", async () => {
    const loadedHost = loadTestHost()
    const markerPath = await createMarkerPath()
    const firstApply = await prepareSession(loadedHost, "apply")
    await firstApply.host.run("Restart", {
      after: [await firstApply.host.ensure("Make marker", makeMarker(markerPath))],
      command: "true",
    })
    await rm(markerPath)
    const hostSession = await prepareSession(loadedHost, "plan")
    await hostSession.host.run("Restart", {
      after: [await hostSession.host.ensure("Make marker", makeMarker(markerPath))],
      command: "true",
    })

    expect(getStatus(hostSession, "Restart")).toBe("ran")
  })
})
