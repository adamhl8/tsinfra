import { describe, expect, it } from "bun:test"

import { err, isErr, messageChain } from "ts-explicit-errors"

import { getFailedCommandOutput, getStepCommandsOf, toHome } from "#core/__tests__/session.ts"
import type { ValidHostOptions } from "#core/hosts/host.ts"
import { createHostMeta } from "#core/hosts/prepare/host-meta.ts"
import { createPreparationRecorder } from "#core/recorder/preparation-recorder.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import { createHostRecord, getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { CheckRecord, StepEntryRecord } from "#core/recorder/records/step.ts"
import { createConvergeStepRecord, getStepCommands } from "#core/recorder/records/step.ts"
import type { SessionRecorder } from "#core/recorder/session-recorder.ts"
import { createSessionRecorder } from "#core/recorder/session-recorder.ts"
import type { Comparison } from "#core/session/handlers/shared/converge.ts"
import type { ValidStepShellOptions } from "#core/session/handlers/shared/options/step.ts"
import type { ValidToolOptions } from "#core/session/handlers/shared/tool-call.ts"
import type { StepKind } from "#core/session/step.ts"
import type { Transport } from "#core/transport.ts"
import { CommandExitError } from "#core/transport/command-exit-error.ts"
import { runLocal } from "#core/transport/local.ts"

// Stand in for `sudo` with a function that prints the command it's given, then runs it.
const transport: Transport = async (cmd) => runLocal(`sudo() { echo "sudo $*"; "$@"; }\n${cmd}`)

const NO_HOST_OPTIONS: ValidHostOptions = { sudo: false, env: {}, secretEnv: {}, path: [] }
const NO_SHELL_OPTIONS: ValidStepShellOptions = { sudo: false, env: {}, secretEnv: {}, path: [] }
const NO_TOOL_OPTIONS: ValidToolOptions = { env: {}, secretEnv: {}, path: [], input: undefined, maskOutput: false }
const HOME = toHome("/home/alice")
const META = createHostMeta("a", HOME, undefined)

/** Starts a step on `sessionRecorder` and returns its recorder and its finisher, and throws when it can't start. */
const startStep = <K extends StepKind>(sessionRecorder: SessionRecorder, stepName: string, kind: K) => {
  const startedStep = sessionRecorder.startStep(stepName, kind)
  if (isErr(startedStep)) throw startedStep
  return startedStep
}

/**
 * Starts a `run` step on a new recorder, and returns the host record, the step's recorder, and its shells, built from
 * `shellOptions`. Start a direct step, because its commands go in its one list with no check to start first.
 */
const startStepWithShells = (shellOptions: ValidStepShellOptions) => {
  const hostRecord = createHostRecord("a", "@local")
  const sessionRecorder = createSessionRecorder({ transport, meta: META, home: HOME }, hostRecord, NO_HOST_OPTIONS)
  const { stepRecorder, finishStep } = startStep(sessionRecorder, "a", "run")
  const stepShells = sessionRecorder.getStepShells(shellOptions, stepRecorder)
  return { hostRecord, sessionRecorder, stepRecorder, finishStep, ...stepShells }
}

/** Starts a `file` step on a new recorder, and returns the host record, the step's recorder, and its shell. */
const startConvergeStepWithShell = (shellOptions: ValidStepShellOptions = NO_SHELL_OPTIONS) => {
  const hostRecord = createHostRecord("a", "@local")
  const sessionRecorder = createSessionRecorder({ transport, meta: META, home: HOME }, hostRecord, NO_HOST_OPTIONS)
  const { stepRecorder } = startStep(sessionRecorder, "a", "file")
  const { stepShell } = sessionRecorder.getStepShells(shellOptions, stepRecorder)
  return { hostRecord, stepRecorder, stepShell }
}

/** Returns the running step's record when it's a converge step's. */
const getRunningConvergeStep = ({ runningStep }: HostRecord) => (runningStep?.isConvergeStep ? runningStep : undefined)

/** Returns the commands among `entries`, each as its text. */
const toCmds = (entries: StepEntryRecord[]) => entries.flatMap((entry) => (entry.kind === "command" ? [entry.cmd] : []))

/** Returns a check's commands as their text, and its comparison. */
const toPlainCheck = ({ entries, comparison }: CheckRecord) => ({ cmds: toCmds(entries), comparison })

const OUT_OF_SYNC: Comparison = { inSync: false, values: { kind: "string", got: "old", want: "new" } }
const IN_SYNC: Comparison = { inSync: true, values: { kind: "string", got: "new", want: "new" } }

/** Returns the running step's options and the commands it recorded. */
const getRunningStep = (hostRecord: HostRecord) => ({
  options: hostRecord.runningStep?.options,
  recordedCmds: getStepCommandsOf(hostRecord.runningStep)?.map(({ cmd }) => cmd),
})

describe("createSessionRecorder", () => {
  it("should mask a sudo password typed at the prompt in the host's options, which preparation recorded without it", () => {
    const hostRecord = createHostRecord("a", "@local")
    const hostOptions: ValidHostOptions = { ...NO_HOST_OPTIONS, sudo: true, env: { NOTE: "sudo takes hunter2" } }
    createPreparationRecorder(hostRecord, hostOptions)

    createSessionRecorder(
      { transport, meta: createHostMeta("a", HOME, "hunter2"), home: HOME },
      hostRecord,
      hostOptions,
    )

    expect(hostRecord.options).toStrictEqual({ sudo: true, env: { NOTE: "sudo takes [MASKED]" } })
  })
})

describe("SessionRecorder.getStepShells", () => {
  it("should run a sudo: true step's script in sudo sh -s, record the script without it, and record sudo", async () => {
    const { hostRecord, stepShell } = startStepWithShells({ ...NO_SHELL_OPTIONS, sudo: true })
    const stdout = await stepShell.exec("echo hi")

    expect({ stdout, ...getRunningStep(hostRecord) }).toStrictEqual({
      stdout: "sudo sh -s\nhi\n",
      options: { sudo: true },
      recordedCmds: ["echo hi"],
    })
  })

  it("should run a step without sudo as it is", async () => {
    const { hostRecord, stepShell } = startStepWithShells(NO_SHELL_OPTIONS)
    const stdout = await stepShell.exec("echo hi")

    expect({ stdout, ...getRunningStep(hostRecord) }).toStrictEqual({
      stdout: "hi\n",
      options: {},
      recordedCmds: ["echo hi"],
    })
  })

  it("should record the options the step set with each secret masked, and its commands as written", async () => {
    const secret = "s3cret-value"
    const env = { URL: "https://example.com" }
    const { hostRecord, stepShell } = startStepWithShells({ ...NO_SHELL_OPTIONS, env, secretEnv: { TOKEN: secret } })
    // Check the secret's length, so the command can see it got the secret without holding or printing it.
    const cmd = `test "\${#TOKEN}" = ${secret.length}`
    const stdout = await stepShell.exec(cmd)

    expect({
      stdout,
      ...getRunningStep(hostRecord),
      hasSecret: JSON.stringify(hostRecord).includes(secret),
    }).toStrictEqual({
      stdout: "",
      options: { env, secretEnv: { TOKEN: "[MASKED]" } },
      recordedCmds: [cmd],
      hasSecret: false,
    })
  })

  it("should give a tool call's shell the step's variables, without running it as root", async () => {
    const { hostRecord, getToolShell } = startStepWithShells({ ...NO_SHELL_OPTIONS, sudo: true, env: { V: "v" } })
    const stdout = await getToolShell("read", NO_TOOL_OPTIONS).exec('printf %s "$V"')

    expect({ stdout, ...getRunningStep(hostRecord) }).toStrictEqual({
      stdout: "v",
      options: { sudo: true, env: { V: "v" } },
      recordedCmds: ['printf %s "$V"'],
    })
  })

  it("should record a tool call on its command, and no tool call on a step's own command", async () => {
    const { hostRecord, stepShell, getToolShell } = startStepWithShells(NO_SHELL_OPTIONS)
    await getToolShell("exec", { ...NO_TOOL_OPTIONS, input: "x", maskOutput: true }).exec("true")
    await stepShell.exec("true")

    expect(getStepCommandsOf(hostRecord.runningStep)?.map(({ toolCall }) => toolCall)).toStrictEqual([
      { toolName: "exec", options: { input: "<content>", maskOutput: true } },
      undefined,
    ])
  })
})

describe("SessionRecorder steps", () => {
  it("should keep a step as the running step until it finishes, then add it to the step records", async () => {
    const hostRecord = createHostRecord("a", "@local")
    const sessionRecorder = createSessionRecorder({ transport, meta: META, home: HOME }, hostRecord, NO_HOST_OPTIONS)
    const { stepRecorder, finishStep } = startStep(sessionRecorder, "a", "run")
    await sessionRecorder.getStepShells(NO_SHELL_OPTIONS, stepRecorder).stepShell.exec("echo hi")
    const whileRunning = [hostRecord.runningStep?.name, getFinishedStepRecords(hostRecord).length]

    finishStep("ran")

    const [stepRecord] = getFinishedStepRecords(hostRecord)

    expect([
      whileRunning,
      hostRecord.runningStep,
      stepRecord?.status,
      getStepCommandsOf(stepRecord)?.map(({ cmd }) => cmd),
    ]).toStrictEqual([["a", 0], undefined, "ran", ["echo hi"]])
  })

  it("should give a failed step to the host's failure, not to the host's entries", () => {
    const hostRecord = createHostRecord("a", "@local")
    const sessionRecorder = createSessionRecorder({ transport, meta: META, home: HOME }, hostRecord, NO_HOST_OPTIONS)
    const error = new Error("boom")
    sessionRecorder.startStep("a", "file")

    sessionRecorder.failStep(error)

    const stepRecord = createConvergeStepRecord("a", "file")

    expect([hostRecord.runningStep, hostRecord.entries, hostRecord.failure]).toStrictEqual([
      undefined,
      [],
      { kind: "step", stepRecord, error, hints: [] },
    ])
  })
})

const SECRET = "s3cret-value"

/** Returns each finished step's name, and each of its commands with its output. */
const getCommandsByStep = (hostRecord: HostRecord) =>
  getFinishedStepRecords(hostRecord).map((stepRecord) => ({
    name: stepRecord.name,
    commands: getStepCommands(stepRecord).map(({ cmd, output }) => ({ cmd, output })),
  }))

/** Returns each command of the running step with its output. */
const getRunningCommands = (hostRecord: HostRecord) =>
  getStepCommandsOf(hostRecord.runningStep)?.map(({ cmd, output }) => ({ cmd, output }))

/** Returns `stdout` as a command's output, with no stderr and exit code 0. */
const toOutput = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 })

describe("SessionRecorder masking", () => {
  it("should mask a secretEnv value from its step on, and still return it to the script", async () => {
    const { hostRecord, sessionRecorder, stepShell, finishStep } = startStepWithShells({
      ...NO_SHELL_OPTIONS,
      secretEnv: { TOKEN: SECRET },
    })
    const stdout = await stepShell.exec('printf %s "$TOKEN"')
    finishStep("ran")
    const readStep = startStep(sessionRecorder, `echo ${SECRET}`, "read")
    await sessionRecorder.getStepShells(NO_SHELL_OPTIONS, readStep.stepRecorder).stepShell.exec(`echo ${SECRET}`)
    readStep.finishStep("observed")

    expect({ stdout, steps: getCommandsByStep(hostRecord) }).toStrictEqual({
      stdout: SECRET,
      steps: [
        { name: "a", commands: [{ cmd: 'printf %s "$TOKEN"', output: toOutput("[MASKED]") }] },
        { name: "echo [MASKED]", commands: [{ cmd: "echo [MASKED]", output: toOutput("[MASKED]\n") }] },
      ],
    })
  })

  it("should mask a maskOutput command's own output, and the value in later commands", async () => {
    const { hostRecord, stepShell } = startStepWithShells(NO_SHELL_OPTIONS)
    // Build the secret from two parts, so the command's own text doesn't hold it.
    const stdout = await stepShell.exec(String.raw`printf '%s-%s\n' s3cret value`, { maskOutput: true })
    await stepShell.exec(`test ${SECRET} = ${SECRET}`)

    expect({ stdout, commands: getRunningCommands(hostRecord) }).toStrictEqual({
      stdout: `${SECRET}\n`,
      commands: [
        { cmd: String.raw`printf '%s-%s\n' s3cret value`, output: toOutput("[MASKED]\n") },
        { cmd: "test [MASKED] = [MASKED]", output: toOutput("") },
      ],
    })
  })

  it("should mask what a maskOutput command printed before ssh failed", async () => {
    const hostRecord = createHostRecord("a", "a.lan")
    const connectionError = err(
      "failed to run the command over ssh",
      new CommandExitError({ stdout: `${SECRET}\n`, stderr: "Connection closed\r\n", exitCode: 255 }, "ssh connection"),
    )
    // oxlint-disable-next-line typescript/require-await - a `Transport` must return a promise
    const failingTransport: Transport = async () => connectionError
    const ctx = { transport: failingTransport, meta: META, home: HOME }
    const sessionRecorder = createSessionRecorder(ctx, hostRecord, NO_HOST_OPTIONS)
    const { stepRecorder } = startStep(sessionRecorder, "a", "run")
    const { stepShell } = sessionRecorder.getStepShells(NO_SHELL_OPTIONS, stepRecorder)
    const commandError = await stepShell.exec("cat key", { maskOutput: true })
    if (!isErr(commandError)) throw new Error("the command didn't fail")
    sessionRecorder.failStep(commandError)

    expect(getFailedCommandOutput(hostRecord.failure?.error)?.stdout).toBe("[MASKED]\n")
  })

  it("should mask one line of a multi-line secret on its own", async () => {
    const { hostRecord, stepShell } = startStepWithShells({
      ...NO_SHELL_OPTIONS,
      secretEnv: { KEY: "first-line\nsecond-line" },
    })
    await stepShell.exec(String.raw`printf "%s\n" "$KEY" | tail -n 1`)

    expect(getRunningCommands(hostRecord)).toStrictEqual([
      { cmd: String.raw`printf "%s\n" "$KEY" | tail -n 1`, output: toOutput("[MASKED]\n") },
    ])
  })

  it("should mask a secret through the failure's error chain, and leave it the same when recorded again", () => {
    const { hostRecord, sessionRecorder } = startStepWithShells({ ...NO_SHELL_OPTIONS, secretEnv: { TOKEN: SECRET } })
    const commandError = err(`exited with code 1: ${SECRET}`, undefined)
    sessionRecorder.failStep(commandError)
    const hostError = sessionRecorder.recordFailure(err("failed to run the host", hostRecord.failure?.error), "host fn")

    expect({
      chain: messageChain(hostError),
      hasSecretInStack: commandError.stack?.includes(SECRET),
    }).toStrictEqual({
      chain: "failed to run the host -> exited with code 1: [MASKED]",
      hasSecretInStack: false,
    })
  })

  it("should mask a secret in each stream of a failed command's error, and in the output it recorded", async () => {
    const { hostRecord, sessionRecorder, stepShell } = startStepWithShells({
      ...NO_SHELL_OPTIONS,
      secretEnv: { TOKEN: SECRET },
    })
    const commandError = await stepShell.exec('echo "out $TOKEN"; echo "err $TOKEN" >&2; exit 1')
    if (!isErr(commandError)) throw new Error("the command didn't fail")
    sessionRecorder.failStep(err("failed to run the fix", commandError))

    expect(getFailedCommandOutput(hostRecord.failure?.error)).toStrictEqual({
      stdout: "out [MASKED]\n",
      stderr: "err [MASKED]\n",
      exitCode: 1,
    })
    expect(JSON.stringify(hostRecord)).not.toContain(SECRET)
  })

  it("should mask a warning", () => {
    const { hostRecord, stepRecorder } = startStepWithShells({ ...NO_SHELL_OPTIONS, secretEnv: { TOKEN: SECRET } })
    stepRecorder.recordWarning({ kind: "missingTarget", target: `/srv/${SECRET}` })
    stepRecorder.recordWarning({ kind: "missingTarget", target: "/srv/plain" })

    expect(hostRecord.runningStep?.warnings).toStrictEqual([
      { kind: "missingTarget", target: "/srv/[MASKED]" },
      { kind: "missingTarget", target: "/srv/plain" },
    ])
  })

  it("should mask a secret in a recorded comparison, and leave the comparison converge holds as it is", () => {
    const { hostRecord, stepRecorder } = startConvergeStepWithShell({
      ...NO_SHELL_OPTIONS,
      secretEnv: { TOKEN: SECRET },
    })
    const comparison: Comparison = { inSync: false, values: { kind: "string", got: "old", want: SECRET } }
    stepRecorder.startCheck("check")
    stepRecorder.recordComparison(comparison)

    expect([getRunningConvergeStep(hostRecord)?.check?.comparison, comparison.values]).toStrictEqual([
      { inSync: false, values: { kind: "string", got: "old", want: "[MASKED]" } },
      { kind: "string", got: "old", want: SECRET },
    ])
  })

  it("should mask a step's own options, and record them after its shell options", () => {
    const { hostRecord, stepRecorder } = startStepWithShells({ ...NO_SHELL_OPTIONS, secretEnv: { TOKEN: SECRET } })
    stepRecorder.recordOptions({ validate: `check ${SECRET}` })

    // Compare the JSON, because it keeps the order the options were recorded in.
    expect(JSON.stringify(hostRecord.runningStep?.options)).toBe(
      JSON.stringify({ secretEnv: { TOKEN: "[MASKED]" }, validate: "check [MASKED]" }),
    )
  })

  it("should mask in one pass, so a secret inside [MASKED] doesn't match, and mask nothing for an empty value", async () => {
    const secretEnv = { TOKEN: SECRET, SHORT: "MASK", EMPTY: "" }
    const { hostRecord, stepShell } = startStepWithShells({ ...NO_SHELL_OPTIONS, secretEnv })
    await stepShell.exec('printf "%s %s|" "$TOKEN" "$SHORT"')

    expect({ ...getRunningStep(hostRecord), commands: getRunningCommands(hostRecord) }).toStrictEqual({
      options: { secretEnv: { TOKEN: "[MASKED]", SHORT: "[MASKED]", EMPTY: "" } },
      recordedCmds: ['printf "%s %s|" "$TOKEN" "$SHORT"'],
      commands: [{ cmd: 'printf "%s %s|" "$TOKEN" "$SHORT"', output: toOutput("[MASKED] [MASKED]|") }],
    })
  })
})

describe("ConvergeStepRecorder", () => {
  it("should record each check after the fix as its own check, with its own commands and comparison", async () => {
    const { hostRecord, stepRecorder, stepShell } = startConvergeStepWithShell()
    stepRecorder.startCheck("check")
    await stepShell.exec("echo before")
    stepRecorder.recordComparison(OUT_OF_SYNC)
    stepRecorder.startFix()
    await stepShell.exec("echo fix")
    stepRecorder.startCheck("verify")
    await stepShell.exec("echo first")
    stepRecorder.recordComparison(OUT_OF_SYNC)
    stepRecorder.startCheck("verify")
    await stepShell.exec("echo second")
    stepRecorder.recordComparison(IN_SYNC)

    const stepRecord = getRunningConvergeStep(hostRecord)

    expect({
      check: stepRecord?.check && toPlainCheck(stepRecord.check),
      fix: stepRecord && toCmds(stepRecord.fix ?? []),
      verify: stepRecord?.verify.map(toPlainCheck),
    }).toStrictEqual({
      check: { cmds: ["echo before"], comparison: OUT_OF_SYNC },
      fix: ["echo fix"],
      verify: [
        { cmds: ["echo first"], comparison: OUT_OF_SYNC },
        { cmds: ["echo second"], comparison: IN_SYNC },
      ],
    })
  })

  it("should drop a command a converge step runs before it starts a check", async () => {
    const { hostRecord, stepRecorder, stepShell } = startConvergeStepWithShell()
    await stepShell.exec("echo early")
    stepRecorder.startCheck("check")
    await stepShell.exec("echo checked")

    expect(getStepCommandsOf(hostRecord.runningStep)?.map(({ cmd }) => cmd)).toStrictEqual(["echo checked"])
  })

  it("should record no comparison during the fix", () => {
    const { hostRecord, stepRecorder } = startConvergeStepWithShell()
    stepRecorder.startCheck("check")
    stepRecorder.recordComparison(OUT_OF_SYNC)
    stepRecorder.startFix()
    stepRecorder.recordComparison(IN_SYNC)

    const stepRecord = getRunningConvergeStep(hostRecord)

    expect([stepRecord?.check?.comparison, stepRecord?.verify]).toStrictEqual([OUT_OF_SYNC, []])
  })

  it("should mask what a step waited on", () => {
    const { hostRecord, stepRecorder } = startConvergeStepWithShell({
      ...NO_SHELL_OPTIONS,
      secretEnv: { TOKEN: SECRET },
    })
    stepRecorder.recordWaitingOn([`Install ${SECRET}`, "Install brew"])

    expect(getRunningConvergeStep(hostRecord)?.waitingOn).toStrictEqual(["Install [MASKED]", "Install brew"])
  })
})
