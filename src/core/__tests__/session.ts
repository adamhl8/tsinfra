import { chmod, copyFile } from "node:fs/promises"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import type { Result } from "ts-explicit-errors"
import { attempt, findCause, isErr, messageChain } from "ts-explicit-errors"

import type { HostConfig, HostDefinition } from "#core/hosts/host.ts"
import { host, hostDefinitionSchema } from "#core/hosts/host.ts"
import type { LoadedHost } from "#core/hosts/load.ts"
import { toLoadedHost } from "#core/hosts/load.ts"
import { finishHosts, initializeHosts } from "#core/hosts/prepare.ts"
import { buildHostDetails } from "#core/hosts/prepare/host-details.ts"
import type { HostFacts } from "#core/hosts/prepare/host-details/facts.ts"
import type { HomeDirectory } from "#core/hosts/prepare/host-details/facts/home.ts"
import { validateHome } from "#core/hosts/prepare/host-details/facts/home.ts"
import { toSavedStatePath } from "#core/hosts/prepare/tsinfra-directory.ts"
import { runHost } from "#core/hosts/run.ts"
import { createPreparationRecorder } from "#core/recorder/preparation-recorder.ts"
import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import { createHostRecord, getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type {
  ConvergeStepRecord,
  FinishedStepRecord,
  StepEntryRecord,
  StepRecord,
} from "#core/recorder/records/step.ts"
import { getStepCommands } from "#core/recorder/records/step.ts"
import { createSessionRecorder } from "#core/recorder/session-recorder.ts"
import { savedStateFileSchema } from "#core/saved-state/schema.ts"
import type { Host } from "#core/session.ts"
import { createHost } from "#core/session.ts"
import type { CliContext, HostSetup } from "#core/session/context.ts"
import type { EnsureOptions } from "#core/session/handlers/ensure/options.ts"
import type { ManualOptions } from "#core/session/handlers/manual/options.ts"
import type { ReadOptions } from "#core/session/handlers/read.ts"
import type { RunOptions } from "#core/session/handlers/run/options.ts"
import type { ChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import type { WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import type { Transport } from "#core/transport.ts"
import { LOCAL_TARGET } from "#core/transport.ts"
import { CommandExitError } from "#core/transport/command-exit-error.ts"
import type { Mode } from "#mode.ts"

const FIXTURES_DIR = path.join(import.meta.dir, "fixtures")

/** Returns `rawHome` checked the way preparation checks it, or throws why it isn't a home directory. */
export const toHome = (rawHome: string): HomeDirectory => {
  const home = validateHome(rawHome)
  if (isErr(home)) throw home
  return home
}

/** Returns every step a host recorded, in order: the steps that finished, then the step that failed, if one did. */
export const getStepRecords = (hostRecord: HostRecord): (FinishedStepRecord | StepRecord)[] => {
  const { failure } = hostRecord
  const finishedStepRecords = getFinishedStepRecords(hostRecord)
  return failure?.kind === "step" ? [...finishedStepRecords, failure.stepRecord] : finishedStepRecords
}

/** Returns the commands `stepRecord` ran, or nothing when there's no step, like an index past the last one. */
export const getStepCommandsOf = (stepRecord: StepRecord | undefined): CommandRecord[] | undefined =>
  stepRecord && getStepCommands(stepRecord)

/** Returns the output of the last step a host recorded, which must be a direct step, like a run. */
export const getLastOutput = (hostRecord: HostRecord): string | undefined => {
  const stepRecord = getStepRecords(hostRecord).at(-1)
  if (!stepRecord || stepRecord.isConvergeStep) throw new Error("the last step isn't a direct step")
  return stepRecord.output
}

/** Returns the records of the converge steps a host finished, in order, so a test can read their checks and fix. */
export const getConvergeStepRecords = (hostRecord: HostRecord) =>
  getFinishedStepRecords(hostRecord).filter((stepRecord) => stepRecord.isConvergeStep)

const onlyCommands = (entries: StepEntryRecord[]) => entries.filter((entry) => entry.kind === "command")

/** Returns a converge step's commands by the part that ran them, with one list for each check after the fix. */
export const getCommandsByPart = (stepRecord: ConvergeStepRecord) => {
  const { check, fix, verify } = stepRecord
  return {
    check: onlyCommands(check?.entries ?? []),
    fix: onlyCommands(fix ?? []),
    verify: verify.map(({ entries }) => onlyCommands(entries)),
  }
}

/** A target that can't be prepared, because ssh rejects the space in it before it reads any config or connects. */
export const UNREACHABLE_TARGET = "unreachable host"

const doNothing = async () => {
  /* empty */
}

/**
 * Returns the CLI context a test runs a host with. Its terminal can't prompt even when `bun test` runs in one, so a
 * test never stops at a prompt.
 */
const createTestCliContext = (mode: Mode): CliContext => ({
  mode,
  terminal: {
    canPrompt: false,
    // oxlint-disable-next-line typescript/require-await - a terminal's `borrow` returns a promise
    borrow: async () => () => {
      /* empty */
    },
  },
  showRunningStep: () => {
    /* empty */
  },
})

/** Gets an invalid value past the types, as a host script can, because Bun runs it without type-checking. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion - a test passes invalid input on purpose, to reach the runtime check
export const castInvalid = (value: unknown) => value as never

export const throwBoom = () => {
  throw new Error("boom")
}

/** Returns a check command that counts its runs in a temp file and prints the count, so each check gets the next one. */
export const createCountingCheck = async () => {
  const counter = path.join(await makeTempDir(), "count")
  return `n=$(( $(cat '${counter}' 2>/dev/null || echo 0) + 1 )); echo "$n" > '${counter}'; echo "$n"`
}

/** What a test sets on a host besides its name and target, like `sudo`. */
type TestHostOptions = Omit<HostConfig, "name" | "target">

/** Validates `hostDefinition` the way loading a host script does, so it gets the same defaults. */
export const loadHostDefinition = (hostDefinition: HostDefinition): LoadedHost =>
  toLoadedHost(hostDefinitionSchema.assert(hostDefinition))

/**
 * Loads a host 'a' on `target`, `@local` by default. The test preload gives a host the same home each time it's
 * prepared, so a test can run several applies on it.
 */
export const loadTestHost = (target: string = LOCAL_TARGET, hostOptions?: TestHostOptions) =>
  loadHostDefinition(host({ name: "a", target, ...hostOptions }, doNothing))

/** Prepares one host the way a run does. */
const prepareHostEntry = async (loadedHost: LoadedHost) => {
  const hostInitializations = await initializeHosts([loadedHost])
  const [hostEntry] = await finishHosts(hostInitializations)
  if (!hostEntry) throw new Error("finishHosts returned no host")
  return hostEntry
}

/** Returns why preparation failed on a host, which the record of an unprepared host always holds. */
export const getPreparationFailure = (hostRecord: HostRecord): Error => {
  const { failure } = hostRecord
  if (failure?.kind !== "preparation") throw new Error("the host's record has no preparation failure")
  return failure.error
}

/** Prepares one host the way a run does, and returns its setup, or why it couldn't be prepared. */
const prepareHostSetup = async (loadedHost: LoadedHost): Promise<Result<HostSetup>> => {
  const hostEntry = await prepareHostEntry(loadedHost)
  return hostEntry.preparation === "prepared" ? hostEntry.hostSetup : getPreparationFailure(hostEntry.hostRecord)
}

/** Prepares a host 'a' on `target`, and returns its setup, or why it couldn't be prepared. */
export const buildHostSetupOn = async (target: string, hostOptions?: TestHostOptions) =>
  prepareHostSetup(loadTestHost(target, hostOptions))

/** Prepares a host 'a' on `@local`. */
export const buildLocalHostSetup = async (hostOptions?: TestHostOptions) => buildHostSetupOn(LOCAL_TARGET, hostOptions)

/** A test's view of a prepared host: the `Host` its function would get, and the record its session fills in. */
interface TestSession {
  host: Host
  hostRecord: HostRecord
  /** The SSH user's home the session resolves `~/` with, which the test preload gives each host. */
  home: HomeDirectory
}

/**
 * Returns the open changes in the saved state file of the test host 'a', checked against the schema the read uses, or
 * nothing when there's no file.
 */
export const readOpenChanges = async ({ home }: { home: HomeDirectory }) => {
  const savedStateFile = bun.file(toSavedStatePath(home, "a"))
  if (!(await savedStateFile.exists())) return

  return savedStateFileSchema.assert(await savedStateFile.text()).openChanges
}

/** Prepares one host the way a run does, and returns its entry, or throws why it couldn't be prepared. */
const preparePreparedHostEntry = async (loadedHost: LoadedHost) => {
  const hostEntry = await prepareHostEntry(loadedHost)
  if (hostEntry.preparation === "failed") throw getPreparationFailure(hostEntry.hostRecord)

  const { hostRecord, hostSetup } = hostEntry
  return { hostRecord, hostSetup }
}

/** Prepares `loadedHost` the way a run does, and creates its session. */
export const prepareSession = async (loadedHost: LoadedHost, mode: Mode): Promise<TestSession> => {
  const { hostSetup, hostRecord } = await preparePreparedHostEntry(loadedHost)
  return { host: createHost(createTestCliContext(mode), hostSetup), hostRecord, home: hostSetup.facts.home }
}

/** Creates a session for a host 'a' on `target`. */
export const createSessionOn = async (target: string, mode: Mode, hostOptions?: TestHostOptions) =>
  prepareSession(loadTestHost(target, hostOptions), mode)

/** Creates a session for a host 'a' on `@local`. */
export const createSession = async (mode: Mode = "apply", hostOptions?: TestHostOptions) =>
  createSessionOn(LOCAL_TARGET, mode, hostOptions)

/**
 * Creates a session for a host 'a' on `@local` whose facts have `facts` in place of the real ones, to stand in for a
 * host this machine isn't, like a Linux one.
 */
export const createSessionWithFacts = async (mode: Mode, facts: Partial<HostFacts>): Promise<TestSession> => {
  const { hostSetup, hostRecord } = await preparePreparedHostEntry(loadTestHost())
  const hostFacts = Object.freeze({ ...hostSetup.facts, ...facts })
  return {
    host: createHost(createTestCliContext(mode), { ...hostSetup, facts: hostFacts }),
    hostRecord,
    home: hostFacts.home,
  }
}

/** Writes a shell script named `name` into `binDir`, to stand in for a command on `PATH`. */
export const writeFakeTool = async (binDir: string, name: string, body: string) => {
  const toolPath = path.join(binDir, name)
  await bun.write(toolPath, `#!/bin/sh\n${body}\n`)
  await chmod(toolPath, 0o755)
}

/**
 * Creates a session for a host 'a' on `@local` where each command goes through `wrapTransport` first. Prepares the host
 * the way a run does, then builds its details again for the final transport, because the setup holds none. Gives the
 * session a second session recorder on the same record, over the wrapped transport.
 */
export const createWrappedSession = async (
  mode: Mode,
  wrapTransport: (transport: Transport) => Transport,
  hostOptions?: TestHostOptions,
): Promise<TestSession> => {
  const loadedHost = loadTestHost(LOCAL_TARGET, hostOptions)
  const { hostSetup, hostRecord } = await preparePreparedHostEntry(loadedHost)

  // Record this second preparation on a recorder of its own, because the session's record already has the first.
  const { name, target, options } = loadedHost
  const preparationRecorder = createPreparationRecorder(createHostRecord(name, target), options)
  const hostDetails = await buildHostDetails(loadedHost, preparationRecorder)
  if (isErr(hostDetails)) throw hostDetails
  if (hostDetails.kind !== "ready") throw new Error("the host needs a sudo password prompt")

  const sessionRecorder = createSessionRecorder(
    { transport: wrapTransport(hostDetails.transport), meta: hostSetup.meta, home: hostSetup.facts.home },
    hostRecord,
    options,
  )
  return {
    host: createHost(createTestCliContext(mode), { ...hostSetup, sessionRecorder }),
    hostRecord,
    home: hostSetup.facts.home,
  }
}

/** Creates a session where the scripts in `binDir` come first on `PATH`. */
const createSessionWithBinDir = async (mode: Mode, binDir: string, hostOptions?: TestHostOptions) =>
  createWrappedSession(mode, (transport) => async (cmd) => transport(`PATH='${binDir}':"$PATH"\n${cmd}`), hostOptions)

/** Creates a session where each of `tools` stands in for a command on `PATH`, by its name and shell script body. */
export const createFakeToolSession = async (
  mode: Mode,
  tools: Record<string, string>,
  hostOptions?: TestHostOptions,
) => {
  const binDir = await makeTempDir()
  await Promise.all(Object.entries(tools).map(async ([name, body]) => writeFakeTool(binDir, name, body)))

  return createSessionWithBinDir(mode, binDir, hostOptions)
}

/** Creates a session with the fake `sudo` and `id` from `fixtures/`, because a test can't rely on real sudo. */
export const createFakeSudoSession = async (mode: Mode) => {
  const binDir = await makeTempDir()
  await copyFile(path.join(FIXTURES_DIR, "fake-sudo.sh"), path.join(binDir, "sudo"))
  await copyFile(path.join(FIXTURES_DIR, "fake-id.sh"), path.join(binDir, "id"))

  const readSudoCalls = async () => {
    const log = bun.file(path.join(binDir, "sudo.log"))
    return (await log.exists()) ? (await log.text()).trim().split("\n") : []
  }

  return { hostSession: await createSessionWithBinDir(mode, binDir), readSudoCalls }
}

/** Prepares `loadedHost` once, and returns the home its saved state goes under, which later preparations reuse. */
export const getPreparedHome = async (loadedHost: LoadedHost) => {
  const { hostSetup } = await preparePreparedHostEntry(loadedHost)
  return hostSetup.facts.home
}

/** What a test passes to `loadHostThatStopsBeforeRun`. */
interface StopsBeforeRunOptions {
  target: string
  hostOptions?: TestHostOptions
  /** Makes the change the run follows. */
  change: (h: Host) => Promise<ChangeStepResult>
  runCommand: string
}

/**
 * Loads a host 'a' whose first apply makes `change` and then fails before the run after it, like an apply that didn't
 * finish. Later applies reach the run. Returns the host, and a function that lets the applies after it reach the run.
 */
export const loadHostThatStopsBeforeRun = (options: StopsBeforeRunOptions) => {
  const { target, hostOptions, change, runCommand } = options
  let isFirstApply = true
  const loadedHost = loadHostDefinition(
    host({ name: "a", target, ...hostOptions }, async (h) => {
      const changeResult = await change(h)
      if (isFirstApply) throwBoom()
      await h.run("Restart", { after: [changeResult], command: runCommand })
    }),
  )

  const reachRun = () => {
    isFirstApply = false
  }
  return { loadedHost, reachRun }
}

/** Prepares one host and runs it, for a test that only cares about its report. */
export const prepareAndRunHost = async (loadedHost: LoadedHost, mode: Mode) =>
  runHost(createTestCliContext(mode), await prepareHostEntry(loadedHost))

/** Reads `cmd` and returns its output, or the thrown error's message chain. */
export const readOrMessage = async (h: Host, cmd: string, options?: ReadOptions) => {
  const output = await attempt(async () => h.read(cmd, options))
  return isErr(output) ? messageChain(output) : output
}

/** Runs `h.ensure` and returns its result, or the thrown error's message chain. */
export const ensureOrMessage = async <T extends WantOf<T>>(h: Host, options: EnsureOptions<T>) => {
  const result = await attempt(async () => h.ensure("Make marker", options))
  return isErr(result) ? messageChain(result) : result
}

/** Runs `h.manual` and returns its result, or the thrown error's message chain. */
export const manualOrMessage = async <T extends WantOf<T>>(h: Host, options: ManualOptions<T>) => {
  const result = await attempt(async () => h.manual("Grant access", options))
  return isErr(result) ? messageChain(result) : result
}

/** Runs `h.file` on `path` and returns its result, or the thrown error's message chain. */
export const fileOrMessage = async (h: Host, ...fileArgs: Parameters<Host["file"]>) => {
  const result = await attempt(async () => h.file(...fileArgs))
  return isErr(result) ? messageChain(result) : result
}

/** Runs `h.dir` on `path` and returns its result, or the thrown error's message chain. */
export const dirOrMessage = async (h: Host, ...dirArgs: Parameters<Host["dir"]>) => {
  const result = await attempt(async () => h.dir(...dirArgs))
  return isErr(result) ? messageChain(result) : result
}

/** Runs `h.link` on `path` and returns its result, or the thrown error's message chain. */
export const linkOrMessage = async (h: Host, ...linkArgs: Parameters<Host["link"]>) => {
  const result = await attempt(async () => h.link(...linkArgs))
  return isErr(result) ? messageChain(result) : result
}

/** Runs `h.run` and returns its result, or the thrown error's message chain. */
export const runOrMessage = async (h: Host, options: RunOptions) => {
  const result = await attempt(async () => h.run("Make marker", options))
  return isErr(result) ? messageChain(result) : result
}

/** Returns the error of the failed command in `error`'s chain, or nothing when there's no error or no such command. */
export const getExitError = (error: unknown) => (isErr(error) ? findCause(error, CommandExitError) : undefined)

/** Returns the output of the failed command in `error`'s chain, or nothing when there's no error or no such command. */
export const getFailedCommandOutput = (error: unknown) => getExitError(error)?.output

/** Returns the message chain of the host's recorded failure, if any. */
export const getFailureMessage = (hostSession: Awaited<ReturnType<typeof createSession>>) => {
  const { failure } = hostSession.hostRecord
  return failure && messageChain(failure.error)
}
