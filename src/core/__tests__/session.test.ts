import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import type { Result } from "ts-explicit-errors"
import { attempt, isErr, messageChain } from "ts-explicit-errors"

import {
  createFakeSudoSession,
  createSession,
  dirOrMessage,
  ensureOrMessage,
  getCommandsByPart,
  getConvergeStepRecords,
  getFailureMessage,
  getStepCommandsOf,
  getStepRecords,
  linkOrMessage,
  readOrMessage,
  runOrMessage,
} from "#core/__tests__/session.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { FinishedStepRecord, StepRecord } from "#core/recorder/records/step.ts"
import { getStepCommands } from "#core/recorder/records/step.ts"
import type { Host } from "#core/session.ts"

const DUPLICATE_ENSURE_NAME = "an earlier ensure step has the same name, and step names must be unique in a host script"

const toPlainResult = <T>(result: Result<T> | undefined) => (isErr(result) ? messageChain(result) : result)

/** Returns a finished step's status, or for the step that failed, the message chain of the host's failure. */
const toPlainStatus = ({ failure }: HostRecord, stepRecord: FinishedStepRecord | StepRecord | undefined) => {
  if (stepRecord && "status" in stepRecord) return stepRecord.status
  return failure && messageChain(failure.error)
}

/** Turns step records into plain values to compare, with a failed step's error as its message chain. */
const toPlainRecords = (hostRecord: HostRecord) =>
  getStepRecords(hostRecord).map((stepRecord) => ({
    name: stepRecord.name,
    kind: stepRecord.kind,
    status: toPlainStatus(hostRecord, stepRecord),
    commands: getStepCommands(stepRecord).map(({ cmd }) => cmd),
  }))

describe("createHost", () => {
  it("should throw the first failure again without running anything once the host has failed", async () => {
    const file = path.join(await makeTempDir(), "ran")
    const hostSession = await createSession()
    await readOrMessage(hostSession.host, "exit 1")

    expect(await readOrMessage(hostSession.host, `touch '${file}'`)).toBe(
      "failed to read 'exit 1' -> exited with code 1",
    )
    expect(await bun.file(file).exists()).toBe(false)
  })

  it("should keep the first failure when a later one doesn't wrap it", async () => {
    const hostSession = await createSession()
    const { host: h } = hostSession

    await Promise.allSettled([
      h.ensure("First", { want: true, check: "sleep 0.1; false", fix: "exit 1" }),
      h.ensure("Second", { want: true, check: "true", fix: "true" }),
    ])

    expect(getFailureMessage(hostSession)).toBe("'ensure' can't run while ensure step 'First' is running")
  })
})

describe("h.meta", () => {
  it("should be frozen", async () => {
    const { host: h } = await createSession()

    expect(Object.isFrozen(h.meta)).toBe(true)
  })

  it("should give the tsinfra directory under the SSH user's home", async () => {
    const { host: h, home } = await createSession()

    expect(h.meta.tsinfraDirectory).toBe(`${home}/.tsinfra`)
  })
})

describe("step results", () => {
  it("should give the script only what ChangeStepResult declares", async () => {
    const hostSession = await createSession("plan")
    const ensureResult = await hostSession.host.ensure("Change", { want: true, check: "false", fix: "true" })
    const runResult = await hostSession.host.run("Follow up", { after: [ensureResult], command: "true" })

    expect([ensureResult, runResult]).toStrictEqual([
      { name: "Change", kind: "ensure", changed: true },
      { name: "Follow up", kind: "run", changed: true },
    ])
    expect(getFinishedStepRecords(hostSession.hostRecord)[0]?.status).toBe("changed")
  })
})

describe("h inside a step", () => {
  it("should fail the host when a check function calls h.inspect", async () => {
    const { host: h } = await createSession()
    const result = await ensureOrMessage(h, {
      want: true,
      check: async () => (await h.inspect("true")).exitCode === 0,
      fix: "true",
    })

    expect(result).toBe(
      "failed to compare the host with what the step wants -> 'inspect' can't run while ensure step 'Make marker' is running",
    )
  })

  it("should fail the host when a check function calls h.read", async () => {
    const hostSession = await createSession()
    const { host: h } = hostSession
    const message =
      "failed to compare the host with what the step wants -> 'read' can't run while ensure step 'Make marker' is running"
    const result = await ensureOrMessage(h, {
      want: true,
      check: async () => (await h.read("true")) === "",
      fix: "true",
    })

    expect(result).toBe(message)
    expect(getFailureMessage(hostSession)).toBe(message)
  })

  it("should fail the host when a check function calls h.ensure", async () => {
    const { host: h } = await createSession()
    const result = await ensureOrMessage(h, {
      want: "v",
      check: async () => {
        await h.ensure("Inner", { want: "v", check: "echo v", fix: "true" })
        return "v"
      },
      fix: "true",
    })

    expect(result).toBe(
      "failed to compare the host with what the step wants -> 'ensure' can't run while ensure step 'Make marker' is running",
    )
  })

  it("should fail the host when a fix function calls h.ensure", async () => {
    const { host: h } = await createSession()
    const result = await ensureOrMessage(h, {
      want: true,
      check: "false",
      fix: async () => {
        await h.ensure("Inner", { want: true, check: "true", fix: "true" })
      },
    })

    expect(result).toBe("failed to run the fix -> 'ensure' can't run while ensure step 'Make marker' is running")
  })

  it("should fail the host when a run function calls h.run", async () => {
    const { host: h } = await createSession()
    const result = await runOrMessage(h, {
      after: "always",
      command: async () => {
        await h.run("Inner", { after: "always", command: "true" })
      },
    })

    expect(result).toBe("'run' can't run while run step 'Make marker' is running")
  })

  it("should fail the host when steps run at once with Promise.all", async () => {
    const hostSession = await createSession()
    const { host: h } = hostSession

    await Promise.allSettled([
      h.ensure("First", { want: true, check: "sleep 0.1", fix: "true" }),
      h.ensure("Second", { want: true, check: "true", fix: "true" }),
    ])

    expect(getFailureMessage(hostSession)).toBe("'ensure' can't run while ensure step 'First' is running")
  })

  it("should name a running read by its command", async () => {
    const hostSession = await createSession()
    const { host: h } = hostSession

    await Promise.allSettled([h.read("sleep 0.1"), h.ensure("Second", { want: true, check: "true", fix: "true" })])

    expect(getFailureMessage(hostSession)).toBe("'ensure' can't run while read step 'sleep 0.1' is running")
  })

  it("should name a running inspect by its command", async () => {
    const hostSession = await createSession()
    const { host: h } = hostSession

    await Promise.allSettled([h.inspect("sleep 0.1"), h.ensure("Second", { want: true, check: "true", fix: "true" })])

    expect(getFailureMessage(hostSession)).toBe("'ensure' can't run while inspect step 'sleep 0.1' is running")
  })

  it("should fail the host when h.read runs alongside a step", async () => {
    const hostSession = await createSession()
    const { host: h } = hostSession

    await Promise.allSettled([h.ensure("First", { want: true, check: "sleep 0.1", fix: "true" }), h.read("true")])

    expect(getFailureMessage(hostSession)).toBe("'read' can't run while ensure step 'First' is running")
  })

  it("should allow calls on h again once a step finishes", async () => {
    const { host: h } = await createSession()

    expect(await h.ensure("First", { want: true, check: "true", fix: "true" })).toMatchObject({ changed: false })
    expect(await h.ensure("Second", { want: true, check: "true", fix: "true" })).toMatchObject({ changed: false })
    expect(await readOrMessage(h, "echo hi")).toBe("hi")
  })
})

describe("step names", () => {
  it("should fail a change step whose name an earlier change step has, without running it", async () => {
    const marker = path.join(await makeTempDir(), "ran")
    const hostSession = await createSession("apply")
    await ensureOrMessage(hostSession.host, { want: true, check: "true", fix: "true" })

    expect(await runOrMessage(hostSession.host, { after: "always", command: `touch '${marker}'` })).toBe(
      DUPLICATE_ENSURE_NAME,
    )
    expect(await bun.file(marker).exists()).toBe(false)
    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      { name: "Make marker", kind: "ensure", status: "unchanged", commands: ["true"] },
      { name: "Make marker", kind: "run", status: DUPLICATE_ENSURE_NAME, commands: [] },
    ])
  })

  it("should fail a duplicate name the same way in plan", async () => {
    const { host: h } = await createSession("plan")
    await ensureOrMessage(h, { want: true, check: "true", fix: "true" })

    expect(await runOrMessage(h, { after: "always", command: "true" })).toBe(DUPLICATE_ENSURE_NAME)
  })

  it("should fail a link on a path an earlier file step has", async () => {
    const directory = await makeTempDir()
    const filePath = path.join(directory, "app.conf")
    const { host: h } = await createSession("apply")
    await h.file(filePath, "a\n")

    expect(await linkOrMessage(h, filePath, path.join(directory, "target"))).toBe(
      "an earlier file step has the same name, and step names must be unique in a host script",
    )
  })

  it("should fail a path step on a path an earlier one wrote with ~/", async () => {
    const { host: h, home } = await createSession("plan")
    await h.file("~/app.conf", "a\n")

    expect(await dirOrMessage(h, path.join(home, "app.conf"))).toBe(
      "an earlier file step has the same path, and a path can have only one file, link, or dir step in a host script",
    )
  })

  it("should fail a path step on a path an earlier one spelled differently", async () => {
    const directory = await makeTempDir()
    const { host: h } = await createSession("plan")
    await h.dir(path.join(directory, "app"))

    expect(await dirOrMessage(h, `${directory}//./app/`)).toBe(
      "an earlier dir step has the same path, and a path can have only one file, link, or dir step in a host script",
    )
  })

  it("should allow a run named for the path an earlier path step resolved", async () => {
    const { host: h, home } = await createSession("plan")
    await h.file("~/app.conf", "a\n")

    expect(await h.run(path.join(home, "app.conf"), { after: "always", command: "true" })).toMatchObject({
      kind: "run",
    })
  })

  it("should fail a run named the way an earlier path step wrote its path", async () => {
    const { host: h } = await createSession("plan")
    await h.file("~/app.conf", "a\n")

    const runResult = await attempt(async () => h.run("~/app.conf", { after: "always", command: "true" }))

    expect(toPlainResult(runResult)).toBe(
      "an earlier file step has the same name, and step names must be unique in a host script",
    )
  })

  it("should allow two reads and two inspects of one command", async () => {
    const { host: h } = await createSession()

    expect(await readOrMessage(h, "echo hi")).toBe("hi")
    expect(await readOrMessage(h, "echo hi")).toBe("hi")
    expect(await h.inspect("echo hi")).toMatchObject({ stdout: "hi" })
    expect(await h.inspect("echo hi")).toMatchObject({ stdout: "hi" })
  })
})

describe("step records", () => {
  it("should record whether a step ran as root", async () => {
    const directory = await makeTempDir()
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.file(path.join(directory, "root.conf"), "a\n", { sudo: true })
    await hostSession.host.file(path.join(directory, "user.conf"), "a\n")
    await hostSession.host.read("true")

    expect(getFinishedStepRecords(hostSession.hostRecord).map(({ options }) => options)).toStrictEqual([
      { sudo: true },
      {},
      {},
    ])
  })

  it("should record an ensure's check, fix, and second check in apply", async () => {
    const marker = path.join(await makeTempDir(), "marker")
    const hostSession = await createSession("apply")
    await ensureOrMessage(hostSession.host, { want: true, check: `test -f '${marker}'`, fix: `touch '${marker}'` })

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      {
        name: "Make marker",
        kind: "ensure",
        status: "changed",
        commands: [`test -f '${marker}'`, `touch '${marker}'`, `test -f '${marker}'`],
      },
    ])
    expect(getConvergeStepRecords(hostSession.hostRecord)[0]?.check?.comparison?.values).toStrictEqual({
      kind: "exit",
      got: 1,
      want: true,
    })
  })

  it("should record only the check in plan", async () => {
    const hostSession = await createSession("plan")
    await ensureOrMessage(hostSession.host, { want: true, check: "false", fix: "true" })

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      {
        name: "Make marker",
        kind: "ensure",
        status: "changed",
        commands: ["false"],
      },
    ])
    expect(getConvergeStepRecords(hostSession.hostRecord)[0]?.check?.comparison?.values).toStrictEqual({
      kind: "exit",
      got: 1,
      want: true,
    })
  })

  it("should record the values a string check compared", async () => {
    const hostSession = await createSession("plan")
    await ensureOrMessage(hostSession.host, { want: "new", check: "echo old", fix: "true" })

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      {
        name: "Make marker",
        kind: "ensure",
        status: "changed",
        commands: ["echo old"],
      },
    ])
    expect(getConvergeStepRecords(hostSession.hostRecord)[0]?.check?.comparison?.values).toStrictEqual({
      kind: "string",
      got: "old",
      want: "new",
    })
  })

  it("should record an inspect as observed, even when its command exits non-zero", async () => {
    const cmd = "exit 3"
    const hostSession = await createSession()
    await hostSession.host.inspect(cmd)

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      { name: cmd, kind: "inspect", status: "observed", commands: [cmd] },
    ])
  })

  it("should record a read with its command's raw output", async () => {
    const cmd = "echo out; echo err >&2"
    const hostSession = await createSession()
    await readOrMessage(hostSession.host, cmd)

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      { name: cmd, kind: "read", status: "observed", commands: [cmd] },
    ])

    const [stepRecord] = getFinishedStepRecords(hostSession.hostRecord)

    expect(toPlainResult(getStepCommandsOf(stepRecord)?.[0]?.output)).toStrictEqual({
      stdout: "out\n",
      stderr: "err\n",
      exitCode: 0,
    })
  })

  it("should record a run that wasn't triggered as unchanged, with no commands", async () => {
    const hostSession = await createSession()
    await runOrMessage(hostSession.host, {
      after: [{ name: "Stay right", kind: "ensure", changed: false }],
      command: "true",
    })

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      { name: "Make marker", kind: "run", status: "unchanged", commands: [] },
    ])
  })

  it("should record an always run as ranAlways, without running it in plan", async () => {
    const hostSession = await createSession("plan")
    await runOrMessage(hostSession.host, { after: "always", command: "true" })

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      { name: "Make marker", kind: "run", status: "ranAlways", commands: [] },
    ])
  })

  it("should record a failed step's error and its failing command's output", async () => {
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, { want: true, check: "false", fix: "echo nope >&2; exit 2" })

    expect(toPlainRecords(hostSession.hostRecord)).toStrictEqual([
      {
        name: "Make marker",
        kind: "ensure",
        status: "failed to run the fix -> exited with code 2: nope",
        commands: ["false", "echo nope >&2; exit 2"],
      },
    ])

    const [stepRecord] = getStepRecords(hostSession.hostRecord)

    expect(toPlainResult(getStepCommandsOf(stepRecord)?.[1]?.output)).toStrictEqual({
      stdout: "",
      stderr: "nope\n",
      exitCode: 2,
    })
  })

  it("should record a failure the script caught as the step's error", async () => {
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, {
      want: true,
      check: "false",
      fix: async ({ exec }) => {
        await attempt(async () => exec("exit 1"))
      },
    })

    expect(toPlainRecords(hostSession.hostRecord)[0]?.status).toBe("failed to run 'exit 1' -> exited with code 1")
    expect(hostSession.hostRecord.failure?.kind).toBe("step")
  })

  it("should record commands from the given read and exec under their step", async () => {
    const file = path.join(await makeTempDir(), "file")
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, {
      want: true,
      check: async ({ read }) => (await read(`cat '${file}' 2>/dev/null || true`)) === "done",
      fix: async ({ exec }) => {
        await exec(`echo done > '${file}'`)
      },
    })

    expect(toPlainRecords(hostSession.hostRecord)[0]?.commands).toStrictEqual([
      `cat '${file}' 2>/dev/null || true`,
      `echo done > '${file}'`,
      `cat '${file}' 2>/dev/null || true`,
    ])
  })

  it("should keep commands in call order when they run at once", async () => {
    const hostSession = await createSession()
    await runOrMessage(hostSession.host, {
      after: "always",
      command: async ({ exec }) => {
        await Promise.all([exec("sleep 0.1; echo a"), exec("echo b")])
      },
    })

    expect(toPlainRecords(hostSession.hostRecord)[0]?.commands).toStrictEqual(["sleep 0.1; echo a", "echo b"])
  })

  it("should record a command in the part running when it was called, not when it finished", async () => {
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, {
      want: true,
      check: async ({ read }) => {
        // Leave this running on purpose, so it finishes during the fix.
        void read("sleep 0.1")
        return (await read("echo old")) === "new"
      },
      fix: "true",
      verify: false,
    })

    const [stepRecord] = getConvergeStepRecords(hostSession.hostRecord)

    expect(stepRecord && getCommandsByPart(stepRecord)).toMatchObject({
      check: [{ cmd: "sleep 0.1" }, { cmd: "echo old" }],
      fix: [{ cmd: "true" }],
      verify: [],
    })
  })

  it("should record steps in the order the script calls them", async () => {
    const hostSession = await createSession()
    await readOrMessage(hostSession.host, "echo hi")
    await ensureOrMessage(hostSession.host, { want: true, check: "true", fix: "true" })

    expect(toPlainRecords(hostSession.hostRecord).map(({ kind }) => kind)).toStrictEqual(["read", "ensure"])
  })

  it("should not record a nested step, or a step after the host failed", async () => {
    const hostSession = await createSession()
    const { host: h } = hostSession
    await ensureOrMessage(h, {
      want: true,
      check: "false",
      fix: async () => {
        await h.ensure("Inner", { want: true, check: "true", fix: "true" })
      },
    })
    await attempt(async () => h.read("echo after"))

    expect(toPlainRecords(hostSession.hostRecord).map(({ name }) => name)).toStrictEqual(["Make marker"])
  })
})

/**
 * Returns what a converge step recorded, with each check as whether it was in sync, and each command as the phase that
 * ran it.
 */
const toConvergeRecord = (hostSession: Awaited<ReturnType<typeof createSession>>) => {
  const { hostRecord } = hostSession
  const [stepRecord] = getStepRecords(hostRecord)
  if (!stepRecord?.isConvergeStep) return

  const commandsByPart = getCommandsByPart(stepRecord)
  return {
    status: toPlainStatus(hostRecord, stepRecord),
    check: stepRecord.check?.comparison?.inSync,
    verify: stepRecord.verify.map(({ comparison }) => comparison?.inSync),
    phases: [
      ...commandsByPart.check.map(() => "check"),
      ...commandsByPart.fix.map(() => "fix"),
      ...commandsByPart.verify.flat().map(() => "verify"),
    ],
  }
}

describe("what a converging step records", () => {
  it("should record a compare and no fix when already in sync", async () => {
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, { want: true, check: "true", fix: "exit 1" })

    expect(toConvergeRecord(hostSession)).toStrictEqual({
      status: "unchanged",
      check: true,
      verify: [],
      phases: ["check"],
    })
  })

  it("should record one compare in plan", async () => {
    const hostSession = await createSession("plan")
    await ensureOrMessage(hostSession.host, { want: true, check: "false", fix: "exit 1" })

    expect(toConvergeRecord(hostSession)).toStrictEqual({
      status: "changed",
      check: false,
      verify: [],
      phases: ["check"],
    })
  })

  it("should record both checks and every phase when the fix works", async () => {
    const marker = path.join(await makeTempDir(), "marker")
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, { want: true, check: `test -f '${marker}'`, fix: `touch '${marker}'` })

    expect(toConvergeRecord(hostSession)).toStrictEqual({
      status: "changed",
      check: false,
      verify: [true],
      phases: ["check", "fix", "verify"],
    })
  })

  it("should run no verify phase with verify off", async () => {
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, { want: true, check: "false", fix: "true", verify: false })

    expect(toConvergeRecord(hostSession)).toStrictEqual({
      status: "changed",
      check: false,
      verify: [],
      phases: ["check", "fix"],
    })
  })

  it("should record both checks when verification fails", async () => {
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, { want: true, check: "false", fix: "true" })

    expect(toConvergeRecord(hostSession)).toStrictEqual({
      status: "verification failed",
      check: false,
      verify: [false],
      phases: ["check", "fix", "verify"],
    })
  })

  it("should keep the first compare when the fix fails", async () => {
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, { want: true, check: "false", fix: "exit 1" })

    expect(toConvergeRecord(hostSession)).toStrictEqual({
      status: "failed to run the fix -> exited with code 1",
      check: false,
      verify: [],
      phases: ["check", "fix"],
    })
  })

  it("should keep the first check when the check after the fix fails", async () => {
    const marker = path.join(await makeTempDir(), "marker")
    const cmd = `test ! -f '${marker}'`
    const hostSession = await createSession()
    await ensureOrMessage(hostSession.host, {
      want: true,
      check: async ({ read }) => {
        await read(cmd)
        return false
      },
      fix: `touch '${marker}'`,
    })

    expect(toConvergeRecord(hostSession)).toStrictEqual({
      status: `failed to compare the host with what the step wants -> failed to read '${cmd}' -> exited with code 1`,
      check: false,
      verify: [undefined],
      phases: ["check", "fix", "verify"],
    })
  })

  it("should record what a waiting step waited on, and run nothing", async () => {
    const hostSession = await createSession("plan")
    const { host: h } = hostSession
    const brew = await h.ensure("Install brew packages", { want: true, check: "false", fix: "true" })
    await h.ensure("Install fish plugins", { needs: [brew], want: true, check: "true", fix: "true" })

    expect(getFinishedStepRecords(hostSession.hostRecord)[1]).toMatchObject({
      status: "waiting",
      waitingOn: ["Install brew packages"],
      check: undefined,
      fix: undefined,
      verify: [],
    })
  })

  it.each([
    ["a read", async (h: Host) => h.read("true")],
    ["an inspect", async (h: Host) => h.inspect("true")],
    ["a run", async (h: Host) => h.run("Run", { after: "always", command: "true" })],
  ])("should record the commands of %s in one list", async (_, callStep) => {
    const hostSession = await createSession()
    await callStep(hostSession.host)

    const [stepRecord] = getFinishedStepRecords(hostSession.hostRecord)

    expect(stepRecord).toMatchObject({ isConvergeStep: false, entries: [{ kind: "command", cmd: "true" }] })
  })
})
