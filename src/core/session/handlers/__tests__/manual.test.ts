import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"

import {
  castInvalid,
  createSession,
  getConvergeStepRecords,
  getFailureMessage,
  getStepRecords,
  loadTestHost,
  manualOrMessage,
  prepareSession,
  readOpenChanges,
} from "#core/__tests__/session.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import { toMilliseconds } from "#core/utils.ts"

const PROMPT = "Turn on Full Disk Access for Terminal."
const CANT_PROMPT_MESSAGE = "can't prompt, because stdin or stderr isn't a terminal"

/** Returns a path in a new temp dir, plus options whose check looks for a file there, and whose fix creates it. */
const createMarkerOptions = async () => {
  const marker = path.join(await makeTempDir(), "marker")
  return { marker, options: { want: true, check: `test -f '${marker}'`, fix: `touch '${marker}'`, prompt: PROMPT } }
}

describe("h.manual in plan", () => {
  it("should record the prompt as depending on the fix for a step with a fix that would change", async () => {
    const { marker, options } = await createMarkerOptions()
    const { host: h, hostRecord } = await createSession("plan")

    expect(await manualOrMessage(h, options)).toMatchObject({ changed: true })
    expect(await bun.file(marker).exists()).toBe(false)
    expect(getConvergeStepRecords(hostRecord)[0]?.prompt).toStrictEqual({ text: PROMPT, dependsOnFix: true })
  })

  it("should record the prompt as not depending on a fix for a step with no fix that would change", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    expect(await manualOrMessage(h, { want: true, check: "false", prompt: PROMPT })).toMatchObject({ changed: true })
    expect(getConvergeStepRecords(hostRecord)[0]?.prompt).toStrictEqual({ text: PROMPT, dependsOnFix: false })
  })

  it("should record no prompt for a step in sync", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    expect(await manualOrMessage(h, { want: true, check: "true", prompt: PROMPT })).toMatchObject({ changed: false })
    expect(getConvergeStepRecords(hostRecord)[0]?.prompt).toBeUndefined()
  })

  it("should record no prompt for a step that waits on needs", async () => {
    const { host: h, hostRecord } = await createSession("plan")
    const brew = await h.ensure("Install brew", { want: true, check: "false", fix: "true" })

    await manualOrMessage(h, { needs: [brew], want: true, check: "false", prompt: PROMPT })

    const [, manualRecord] = getConvergeStepRecords(hostRecord)

    expect(manualRecord).toMatchObject({ status: "waiting", prompt: undefined })
  })
})

describe("h.manual in apply", () => {
  it("should return changed without recording the prompt when the fix is enough", async () => {
    const { marker, options } = await createMarkerOptions()
    const { host: h, hostRecord } = await createSession("apply")

    expect(await manualOrMessage(h, options)).toMatchObject({ changed: true })
    expect(await bun.file(marker).exists()).toBe(true)
    expect(getConvergeStepRecords(hostRecord)[0]?.prompt).toBeUndefined()
  })

  it("should fail without a terminal after a fix that isn't enough, with the prompt recorded and its change open", async () => {
    const hostSession = await createSession("apply")

    expect(await manualOrMessage(hostSession.host, { want: true, check: "false", fix: "true", prompt: PROMPT })).toBe(
      CANT_PROMPT_MESSAGE,
    )
    expect(getStepRecords(hostSession.hostRecord).at(-1)?.prompt).toStrictEqual({ text: PROMPT, dependsOnFix: false })
    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Grant access": [] })
  })

  it("should fail without a terminal for a step with no fix, with no fix phase, the prompt recorded, and its change open", async () => {
    const hostSession = await createSession("apply")

    expect(await manualOrMessage(hostSession.host, { want: true, check: "false", prompt: PROMPT })).toBe(
      CANT_PROMPT_MESSAGE,
    )
    expect(getFailureMessage(hostSession)).toBe(CANT_PROMPT_MESSAGE)
    expect(getStepRecords(hostSession.hostRecord).at(-1)).toMatchObject({
      prompt: { text: PROMPT, dependsOnFix: false },
      fix: [],
    })
    expect(await readOpenChanges(hostSession)).toStrictEqual({ "Grant access": [] })
  })

  it("should resume on the next apply once someone did the work", async () => {
    const { marker, options } = await createMarkerOptions()
    const { fix: _fix, ...noFixOptions } = options
    const loadedHost = loadTestHost()

    expect(await manualOrMessage((await prepareSession(loadedHost, "apply")).host, noFixOptions)).toBe(
      CANT_PROMPT_MESSAGE,
    )

    await bun.write(marker, "")
    const hostSession = await prepareSession(loadedHost, "apply")

    expect(await manualOrMessage(hostSession.host, noFixOptions)).toMatchObject({ changed: true })
    expect(getFinishedStepRecords(hostSession.hostRecord)).toMatchObject([{ name: "Grant access", status: "resume" }])
  })

  it("should mask a secret from secretEnv in the prompt", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    await manualOrMessage(h, {
      want: true,
      check: "false",
      prompt: "Paste s3cret-token into the app.",
      secretEnv: { TOKEN: "s3cret-token" },
    })

    expect(getConvergeStepRecords(hostRecord)[0]?.prompt?.text).toBe("Paste [MASKED] into the app.")
  })
})

describe("h.manual's options", () => {
  it("should record autoVerify with its interval's default, for true too, and without an unset timeout", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    await h.manual("Grant access", { want: true, check: "true", prompt: PROMPT, autoVerify: true })
    await h.manual("Approve prompts", { want: true, check: "true", prompt: PROMPT, autoVerify: { timeout: 60_000 } })
    await h.manual("Sign in", { want: true, check: "true", prompt: PROMPT, autoVerify: { interval: 5000 } })

    const [manualRecord, timedRecord, untimedRecord] = getConvergeStepRecords(hostRecord)

    expect(manualRecord?.options).toStrictEqual({ autoVerify: { interval: toMilliseconds(2000) } })
    expect(timedRecord?.options).toStrictEqual({
      autoVerify: { timeout: toMilliseconds(60_000), interval: toMilliseconds(2000) },
    })
    expect(untimedRecord?.options).toStrictEqual({ autoVerify: { interval: toMilliseconds(5000) } })
  })

  it("should record no autoVerify at its default", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    await h.manual("Grant access", { want: true, check: "true", prompt: PROMPT, autoVerify: false })

    expect(getConvergeStepRecords(hostRecord)[0]?.options).toStrictEqual({})
  })
})

describe("h.manual with invalid input", () => {
  it.each([
    ["a missing prompt", undefined, "prompt must be a string"],
    ["an empty prompt", "", "prompt must be non-empty"],
    ["a prompt that isn't a string", 1, "prompt must be a string"],
  ])("should fail with %s", async (_label, prompt, message) => {
    const { host: h } = await createSession("plan")

    expect(await manualOrMessage(h, castInvalid({ want: true, check: "true", prompt }))).toBe(
      `failed to validate the options given to 'manual' -> ${message}`,
    )
  })

  it("should fail with an autoVerify interval that isn't a positive integer", async () => {
    const { host: h } = await createSession("plan")

    expect(await manualOrMessage(h, { want: true, check: "true", prompt: PROMPT, autoVerify: { interval: 0 } })).toBe(
      "failed to validate the options given to 'manual' -> autoVerify.interval must be positive",
    )
  })

  it("should fail with a command check for a record want", async () => {
    const { host: h } = await createSession("plan")

    expect(await manualOrMessage(h, castInvalid({ want: { a: "1" }, check: "echo a=1", prompt: PROMPT }))).toBe(
      "failed to validate the options given to 'manual' -> check must be a check function for a record want (was a command)",
    )
  })
})
