import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"

import {
  castInvalid,
  createSession,
  getFailureMessage,
  getStepRecords,
  runOrMessage,
  throwBoom,
} from "#core/__tests__/session.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { ChangeTools } from "#core/session/handlers/tools.ts"

const PROMPT = "Log out and back in."
const CANT_PROMPT_MESSAGE = "can't prompt, because stdin or stderr isn't a terminal"

const createMarker = async () => path.join(await makeTempDir(), "marker")

describe("h.run", () => {
  it("should run an always run in apply and return changed", async () => {
    const marker = await createMarker()
    const { host: h } = await createSession("apply")

    expect(await runOrMessage(h, { after: "always", command: `touch '${marker}'` })).toMatchObject({ changed: true })
    expect(await bun.file(marker).exists()).toBe(true)
  })

  it("should fail the host without running when after is empty", async () => {
    const marker = await createMarker()
    const hostSession = await createSession("apply")
    const message = "failed to validate the options given to 'run' -> after must be non-empty"

    expect(await runOrMessage(hostSession.host, { after: [], command: `touch '${marker}'` })).toBe(message)
    expect(getFailureMessage(hostSession)).toBe(message)
    expect(await bun.file(marker).exists()).toBe(false)
  })

  it("should return changed in plan without running", async () => {
    const marker = await createMarker()
    const { host: h } = await createSession("plan")

    expect(await runOrMessage(h, { after: "always", command: `touch '${marker}'` })).toMatchObject({ changed: true })
    expect(await bun.file(marker).exists()).toBe(false)
  })

  it("should run after a step that changed", async () => {
    const marker = await createMarker()
    const { host: h } = await createSession("apply")
    const unchanged = await h.ensure("Stay right", { want: true, check: "true", fix: "true" })
    const changed = await h.ensure("Change", { want: true, check: "false", fix: "true", verify: false })

    expect(await runOrMessage(h, { after: [unchanged, changed], command: `touch '${marker}'` })).toMatchObject({
      changed: true,
    })
    expect(await bun.file(marker).exists()).toBe(true)
  })

  it("should not run after steps that were all unchanged", async () => {
    const marker = await createMarker()
    const { host: h } = await createSession("apply")
    const unchanged = await h.ensure("Stay right", { want: true, check: "true", fix: "true" })

    expect(await runOrMessage(h, { after: [unchanged], command: `touch '${marker}'` })).toMatchObject({
      changed: false,
    })
    expect(await bun.file(marker).exists()).toBe(false)
  })

  it("should fail the host with the run's name when the command fails", async () => {
    const hostSession = await createSession()
    const message = "exited with code 2"

    expect(await runOrMessage(hostSession.host, { after: "always", command: "echo nope >&2; exit 2" })).toBe(message)
    expect(getFailureMessage(hostSession)).toBe(message)
  })
})

/** Returns each finished step's status, by its name. */
const getStatuses = (hostSession: Awaited<ReturnType<typeof createSession>>) => {
  const { hostRecord } = hostSession
  return Object.fromEntries(getFinishedStepRecords(hostRecord).map(({ name, status }) => [name, status]))
}

describe("h.run with a prompt in plan", () => {
  it("should record that the prompt will come for a run that always runs", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    expect(await runOrMessage(h, { after: "always", prompt: PROMPT })).toMatchObject({ changed: true })
    expect(getFinishedStepRecords(hostRecord)[0]?.prompt).toStrictEqual({ text: PROMPT, when: "willPrompt" })
  })

  it("should record that the prompt will come for a run after a step that would change", async () => {
    const { host: h, hostRecord } = await createSession("plan")
    const changed = await h.ensure("Change", { want: true, check: "false", fix: "true" })

    expect(await runOrMessage(h, { after: [changed], prompt: PROMPT })).toMatchObject({ changed: true })
    expect(getFinishedStepRecords(hostRecord)[1]?.prompt).toStrictEqual({ text: PROMPT, when: "willPrompt" })
  })

  it("should record no prompt for a run after steps that were all unchanged", async () => {
    const { host: h, hostRecord } = await createSession("plan")
    const unchanged = await h.ensure("Stay right", { want: true, check: "true", fix: "true" })

    expect(await runOrMessage(h, { after: [unchanged], prompt: PROMPT })).toMatchObject({ changed: false })
    expect(getFinishedStepRecords(hostRecord)[1]?.prompt).toBeUndefined()
  })
})

describe("h.run with a prompt in apply", () => {
  it("should fail the host where it would prompt, with no terminal", async () => {
    const hostSession = await createSession("apply")

    expect(await runOrMessage(hostSession.host, { after: "always", prompt: PROMPT })).toBe(CANT_PROMPT_MESSAGE)
    expect(getFailureMessage(hostSession)).toBe(CANT_PROMPT_MESSAGE)
  })
})

describe("h.run's status", () => {
  it.each(["apply", "plan"] as const)("should mark an always run ranAlways in %s", async (mode) => {
    const hostSession = await createSession(mode)
    await hostSession.host.run("Prune", { after: "always", command: "true" })

    expect(getStatuses(hostSession)).toStrictEqual({ Prune: "ranAlways" })
  })

  it.each(["apply", "plan"] as const)(
    "should mark a chain of runs after an always run ranAlways in %s",
    async (mode) => {
      const hostSession = await createSession(mode)
      const prune = await hostSession.host.run("Prune", { after: "always", command: "true" })
      const restart = await hostSession.host.run("Restart", { after: [prune], command: "true" })
      await hostSession.host.run("Notify", { after: [restart], command: "true" })

      expect(getStatuses(hostSession)).toStrictEqual({ Prune: "ranAlways", Restart: "ranAlways", Notify: "ranAlways" })
    },
  )

  it.each(["apply", "plan"] as const)(
    "should mark a run after an always run and a step that changed ran in %s",
    async (mode) => {
      const hostSession = await createSession(mode)
      const prune = await hostSession.host.run("Prune", { after: "always", command: "true" })
      const changed = await hostSession.host.ensure("Change", {
        want: true,
        check: "false",
        fix: "true",
        verify: false,
      })
      await hostSession.host.run("Restart", { after: [prune, changed], command: "true" })

      expect(getStatuses(hostSession)).toStrictEqual({ Prune: "ranAlways", Change: "changed", Restart: "ran" })
    },
  )

  it.each(["apply", "plan"] as const)(
    "should mark a run after an always run and a step that was already right ranAlways in %s",
    async (mode) => {
      const hostSession = await createSession(mode)
      const prune = await hostSession.host.run("Prune", { after: "always", command: "true" })
      const unchanged = await hostSession.host.ensure("Stay right", { want: true, check: "true", fix: "true" })
      await hostSession.host.run("Restart", { after: [prune, unchanged], command: "true" })

      expect(getStatuses(hostSession)).toStrictEqual({
        Prune: "ranAlways",
        "Stay right": "unchanged",
        Restart: "ranAlways",
      })
    },
  )
})

describe("h.run with a function", () => {
  it("should run the commands in order", async () => {
    const file = path.join(await makeTempDir(), "lines")
    const { host: h } = await createSession()
    const result = await runOrMessage(h, {
      after: "always",
      command: async ({ exec }) => {
        await exec(`echo a >> '${file}'`)
        await exec(`echo b >> '${file}'`)
      },
    })

    expect(result).toMatchObject({ changed: true })
    expect(await bun.file(file).text()).toBe("a\nb\n")
  })

  it("should stop at the first failed command and fail the host with the run's name", async () => {
    const marker = await createMarker()
    const hostSession = await createSession()
    const message = "failed to run 'exit 2' -> exited with code 2"
    const result = await runOrMessage(hostSession.host, {
      after: "always",
      command: async ({ exec }) => {
        await exec("exit 2")
        await exec(`touch '${marker}'`)
      },
    })

    expect(result).toBe(message)
    expect(getFailureMessage(hostSession)).toBe(message)
    expect(await bun.file(marker).exists()).toBe(false)
  })

  it("should fail the host with the run's name when the function throws", async () => {
    const { host: h } = await createSession()

    expect(await runOrMessage(h, { after: "always", command: throwBoom })).toBe("boom")
  })

  it.each([
    { description: "a number", returned: 1, type: "number" },
    // oxlint-disable-next-line unicorn/no-null - a run function can't return null, unlike `undefined`
    { description: "null", returned: null, type: "null" },
    { description: "a list", returned: ["a"], type: "array" },
    { description: "an error it didn't throw", returned: new Error("boom"), type: "Error" },
  ])("should fail the host when the function returns $description", async (testCase) => {
    const { returned, type } = testCase
    const { host: h } = await createSession()
    const command = async ({ exec }: ChangeTools) => {
      await exec("true")
      return returned
    }

    expect(await runOrMessage(h, castInvalid({ after: "always", command }))).toBe(
      `failed to validate the value the command returned -> must be a string or nothing (was ${type})`,
    )
  })

  it("should not call the function in plan", async () => {
    const marker = await createMarker()
    const { host: h } = await createSession("plan")
    const result = await runOrMessage(h, {
      after: "always",
      command: async ({ exec }) => {
        await exec(`touch '${marker}'`)
      },
    })

    expect(result).toMatchObject({ changed: true })
    expect(await bun.file(marker).exists()).toBe(false)
  })
})

/** Returns the output the host's last step recorded. */
const getLastOutput = (hostRecord: HostRecord) => {
  const stepRecord = getStepRecords(hostRecord).at(-1)
  if (!stepRecord || stepRecord.isConvergeStep) throw new Error("the last step isn't a direct step")
  return stepRecord.output
}

describe("h.run's output", () => {
  it("should record a command's stdout, trimmed, without its stderr", async () => {
    const { host: h, hostRecord } = await createSession()
    await h.run("Update", { after: "always", command: "echo; echo '  a'; echo b; echo progress >&2" })

    expect(getLastOutput(hostRecord)).toBe("a\nb")
  })

  it("should record the string a function returned, trimmed", async () => {
    const { host: h, hostRecord } = await createSession()
    await h.run("Update", {
      after: "always",
      command: async ({ exec }) => {
        const version = await exec("echo 2")
        return ` 1 -> ${version}\n`
      },
    })

    expect(getLastOutput(hostRecord)).toBe("1 -> 2")
  })

  it.each([
    { description: "a command that prints only whitespace", command: "echo '  '" },
    {
      description: "a function that returns nothing",
      command: async ({ exec }: ChangeTools) => {
        await exec("echo a")
      },
    },
    {
      description: "a function that returns only whitespace",
      command: async ({ exec }: ChangeTools) => `${await exec("true")} \n`,
    },
  ])("should record none for $description", async (testCase) => {
    const { command } = testCase
    const { host: h, hostRecord } = await createSession()
    await h.run("Update", { after: "always", command })

    expect(getLastOutput(hostRecord)).toBeUndefined()
  })

  it("should record none in plan", async () => {
    const { host: h, hostRecord } = await createSession("plan")
    await h.run("Update", { after: "always", command: "echo a" })

    expect(getLastOutput(hostRecord)).toBeUndefined()
  })

  it("should mask a secretEnv value", async () => {
    const { host: h, hostRecord } = await createSession()
    await h.run("Update", { after: "always", secretEnv: { TOKEN: "s3cret" }, command: 'echo "token: $TOKEN"' })

    expect(getLastOutput(hostRecord)).toBe("token: [MASKED]")
  })

  it("should mask what a maskOutput command printed", async () => {
    const { host: h, hostRecord } = await createSession()
    await h.run("Update", {
      after: "always",
      command: async ({ exec }) => exec("echo s3cret", { maskOutput: true }),
    })

    expect(getLastOutput(hostRecord)).toBe("[MASKED]")
  })

  it("should keep the output when recording the run on the steps it follows fails", async () => {
    const { host: h, hostRecord } = await createSession()
    const changed = await h.ensure("Change", { want: true, check: "false", fix: "true", verify: false })
    const stateDirectory = path.join(h.meta.tsinfraDirectory, "state")
    // Put a file where the state directory goes, so the write after the command fails.
    const command = `rm -r '${stateDirectory}' && touch '${stateDirectory}' && echo done`

    expect(await runOrMessage(h, { after: [changed], command })).toStartWith("failed to write the saved state")
    expect(getLastOutput(hostRecord)).toBe("done")
  })
})

describe("h.run with invalid input", () => {
  it.each([
    {
      description: "has no after",
      options: { command: "true" },
      message: 'after must be an array or "always" (was missing)',
    },
    {
      description: "has an after that holds something other than step results",
      options: { after: [undefined], command: "true" },
      message: "after[0] must be an object",
    },
    {
      description: "follows a step that can't change the host",
      options: { after: [{ name: "uname -m", kind: "read", changed: false }], command: "true" },
      message: 'after[0].kind must be "dir", "ensure", "file", "link", "manual" or "run"',
    },
    {
      description: "has neither a command nor a prompt",
      options: { after: "always" },
      message: "a run takes a command or a prompt",
    },
    {
      description: "has both a command and a prompt",
      options: { after: "always", command: "true", prompt: "Log out and back in." },
      message: "a run takes a command or a prompt, not both",
    },
    {
      description: "has an empty prompt",
      options: { after: "always", prompt: "" },
      message: "prompt must be non-empty",
    },
    {
      description: "has a command that is neither a string nor a function",
      options: { after: "always", command: 1 },
      message: "command must be a string or an object",
    },
  ])("should fail a run that $description", async (testCase) => {
    const { options, message } = testCase
    const { host: h } = await createSession("plan")

    expect(await runOrMessage(h, castInvalid(options))).toBe(
      `failed to validate the options given to 'run' -> ${message}`,
    )
  })
})
