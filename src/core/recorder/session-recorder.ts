import type { Result } from "ts-explicit-errors"
import { err } from "ts-explicit-errors"

import type { ValidHostOptions } from "#core/hosts/host.ts"
import type { HomeDirectory } from "#core/hosts/prepare/host-details/facts/home.ts"
import type { HostMeta } from "#core/hosts/prepare/host-meta.ts"
import { getFailureHints } from "#core/recorder/failure-hints.ts"
import type { Mask } from "#core/recorder/masking.ts"
import { addSecret, maskSecrets } from "#core/recorder/masking.ts"
import type { CommandRecord, ToolCallRecord } from "#core/recorder/records/command.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import type { SessionFailureKind } from "#core/recorder/records/host/failure.ts"
import { toOptionsRecord } from "#core/recorder/records/options.ts"
import type { StepEntryRecord, StepLogRecord, StepRecord } from "#core/recorder/records/step.ts"
import { getStepCommands } from "#core/recorder/records/step.ts"
import type { ConvergeStepRecorder } from "#core/recorder/session-recorder/converge-step-recorder.ts"
import { createConvergeStep } from "#core/recorder/session-recorder/converge-step-recorder.ts"
import type { RunStepRecorder } from "#core/recorder/session-recorder/run-step-recorder.ts"
import { createRunStep } from "#core/recorder/session-recorder/run-step-recorder.ts"
import type { CreatedStep, StepRecorder } from "#core/recorder/session-recorder/step-recorder.ts"
import { createDirectStep } from "#core/recorder/session-recorder/step-recorder.ts"
import type { LogKind } from "#core/session/handlers/log.ts"
import type { ValidStepShellOptions } from "#core/session/handlers/shared/options/step.ts"
import type { ToolOptions, ValidToolOptions } from "#core/session/handlers/shared/tool-call.ts"
import type { GetToolShell, ToolName } from "#core/session/handlers/tools.ts"
import type { ConvergeStepKind, StepKind, StepStatusOf } from "#core/session/step.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"
import { resolvePath } from "#core/shared/host-path.ts"
import type { Transport } from "#core/transport.ts"
import { getPrintedOutput } from "#core/transport/command-exit-error.ts"
import type { CommandRecorder, RecordOutput, Shell, ShellEnvironment } from "#core/transport/shell.ts"
import { createShell } from "#core/transport/shell.ts"

/** A step's shells, which both record each command under the step. */
interface StepShells {
  /** Runs the step's own commands with its options. */
  stepShell: Shell
  /**
   * Returns a shell for one tool call, which records the call on its command. It runs with the step's variables, then
   * the call's, so the call's value wins for a name both set. It never runs as root, because no tool takes `sudo`.
   */
  getToolShell: GetToolShell
}

/** Records the session's part of a host's run, once preparation has finished: each step, and the host's failure. */
export interface SessionRecorder extends HostFailureRecorder, LogRecorder {
  /**
   * Records the shell options the running step set through `stepRecorder`, and returns its shells, built once for the
   * step. Recording and building in one call keeps the record and the commands from disagreeing.
   */
  getStepShells: (options: ValidStepShellOptions, stepRecorder: StepRecorder) => StepShells
  /**
   * Records a new step, marks it running, and returns its record, the recorder for its kind, which its code records
   * through, and the function that finishes it. Fails when another step is running.
   */
  startStep: <K extends StepKind>(stepName: string, kind: K) => Result<StartedStep<K>>
  /** Fails the running step with `error`, and marks no step as running. */
  failStep: (error: Error) => void
}

/**
 * A step that started: its record, the recorder its code records through, and the function that finishes it, which
 * stays off the recorder so the step's code can't finish its own step.
 */
export interface StartedStep<K extends StepKind> {
  /** The step's record, which its recorder fills in as it runs. */
  stepRecord: StepRecord
  stepRecorder: StepRecorderOf<K>
  /** Records the step's status, and marks no step as running. Fails the step instead when the host failed while it ran. */
  finishStep: (status: StepStatusOf<K>) => void
}

/** Reads and records the host's one failure, which the script boundary checks on every call. */
export interface HostFailureRecorder {
  /** Returns the error the host failed with, or nothing while it hasn't failed. */
  getFailure: () => Error | undefined
  /**
   * Keeps `error` as the host's failure, and returns the error the host ends up with. A new failure is of `kind`, until
   * a step that was running makes it its own when it finishes.
   */
  recordFailure: (error: Error, kind: SessionFailureKind) => Error
}

/** Records what the script logs with `h.log`. */
export interface LogRecorder {
  /**
   * Records a log the script logged, masked. Records it as an entry of the running step, in its open check or fix, or
   * as an entry of the host when no step is running.
   */
  recordLog: (logKind: LogKind, text: string) => void
}

type StepRecorderByKind = {
  [K in StepKind]: K extends ConvergeStepKind ? ConvergeStepRecorder : K extends "run" ? RunStepRecorder : StepRecorder
}

/** The recorder a step of kind `K` records through. */
export type StepRecorderOf<K extends StepKind> = StepRecorderByKind[K]

// Create each kind of step in the shape of its record, with its recorder.
// Key it by every kind, so `startStep` gets each kind's recorder type from it.
const STEP_CREATORS: {
  [K in StepKind]: (stepName: string, kind: K, mask: Mask) => CreatedStep<StepRecorderOf<K>, StepStatusOf<K>>
} = {
  file: createConvergeStep,
  link: createConvergeStep,
  dir: createConvergeStep,
  ensure: createConvergeStep,
  manual: createConvergeStep,
  run: createRunStep,
  read: createDirectStep,
  inspect: createDirectStep,
}

/** What the session recorder is given about a prepared host: how to run its commands, and what to mask and resolve. */
interface SessionRecorderContext {
  /** The host's final transport, which each step's shells run their commands on. */
  transport: Transport
  /** Holds the host's sudo password, which is masked from the start. */
  meta: HostMeta
  /** The SSH user's home, which a `~/` in a `path` resolves to. */
  home: HomeDirectory
}

/**
 * Records a host's session on `hostRecord`, running its commands on the context's `transport`. Keeps `transport` to
 * itself, so the session can only reach it through shells that record. Masks every value it records with the secrets
 * the host knows so far, so the record never holds a secret.
 */
export const createSessionRecorder = (
  ctx: SessionRecorderContext,
  hostRecord: HostRecord,
  hostOptions: ValidHostOptions,
): SessionRecorder => {
  const { transport, meta, home } = ctx

  // Hold where the running step's commands and logs go, because they reach it through here, not through its code.
  let getRunningStepEntries: (() => StepEntryRecord[] | undefined) | undefined
  const secrets = new Set<string>()

  // Mask the sudo password before any step, because the script can pass it to a command through `h.meta`.
  if (meta.sudoPassword !== undefined) addSecret(secrets, meta.sudoPassword)

  const mask: Mask = (value) => maskSecrets(value, secrets)

  /**
   * Returns a command recorder that records each command in the running step's entries, with `toolCallRecord` when
   * given.
   */
  const createCommandRecorder = (toolCallRecord?: ToolCallRecord): CommandRecorder => ({
    recordCommand: (shellCommand) => {
      const cmd = mask(shellCommand.cmd)
      const commandRecord: CommandRecord = {
        kind: "command",
        ...shellCommand,
        cmd,
        toolCall: toolCallRecord,
        output: undefined,
      }
      // Record the command before it runs, so it's in the check or the fix that started it.
      getRunningStepEntries?.()?.push(commandRecord)

      const recordOutput: RecordOutput = (output, maskOutput) => {
        // Add the trimmed stdout, because that's what the `read` tool returns to the script.
        // Add it when ssh failed too, because the error holds what the command printed before that.
        const printedOutput = getPrintedOutput(output)
        if (maskOutput && printedOutput) addSecret(secrets, printedOutput.stdout.trim())
        commandRecord.output = mask(output)
      }
      return recordOutput
    },
  })

  /**
   * Returns `environment` with what `envOptions` sets in it. A variable replaces the one `environment` has, and `path`
   * goes in front of its entries. Masks each `secretEnv` value from then on.
   */
  const extendEnvironment = (environment: ShellEnvironment, envOptions: Required<EnvOptions>): ShellEnvironment => {
    const { env, secretEnv, path } = envOptions
    for (const value of Object.values(secretEnv)) addSecret(secrets, value)

    const resolvedPath = path.map((entry) => resolvePath(entry, home))
    return {
      variables: { ...environment.variables, ...env, ...secretEnv },
      path: [...resolvedPath, ...environment.path],
    }
  }

  // Build the host's environment before the script runs, so its `secretEnv` values are masked before any step.
  const hostEnvironment = extendEnvironment({ variables: {}, path: [] }, hostOptions)

  // Mask the host's options again, because preparation recorded them before the sudo password was typed at the prompt.
  hostRecord.options = mask(hostRecord.options)

  const getStepShells = (shellOptions: ValidStepShellOptions, stepRecorder: StepRecorder): StepShells => {
    const { sudo } = shellOptions
    const stepEnvironment = extendEnvironment(hostEnvironment, shellOptions)
    const stepShell = createShell(transport, { sudo, ...stepEnvironment, commandRecorder: createCommandRecorder() })

    stepRecorder.recordOptions(shellOptions)

    const getToolShell = (toolName: ToolName, _toolOptions: ValidToolOptions): Shell => {
      const toolEnvironment = extendEnvironment(stepEnvironment, _toolOptions)

      const options = mask(toOptionsRecord<ToolOptions>(_toolOptions))
      const toolCallRecord: ToolCallRecord = { toolName, options }

      return createShell(transport, {
        sudo: false,
        ...toolEnvironment,
        commandRecorder: createCommandRecorder(toolCallRecord),
      })
    }

    return { stepShell, getToolShell }
  }

  // Keep the first failure's error, because calls made at once with `Promise.all` can each fail.
  // Replace it only with an error that wraps it, which adds context such as the step's name.
  const keepError = (error: Error): Error => {
    const keptError = hostRecord.failure?.error
    return keptError === undefined || error.cause === keptError ? error : keptError
  }

  const recordFailure = (_error: Error, kind: SessionFailureKind): Error => {
    const error = mask(_error)
    const { failure } = hostRecord
    // Keep an existing failure's kind, and only update its error, because the failure is already where it came from.
    // `callOrFail` records again the error a step's failure already holds, and calls made at once can each fail.
    if (failure) {
      failure.error = keepError(error)
      return failure.error
    }

    hostRecord.failure = { kind, error, hints: [] }
    return error
  }

  /** Marks no step as running, and returns the record of the step that was. */
  const endStep = () => {
    const { runningStep } = hostRecord
    hostRecord.runningStep = undefined
    getRunningStepEntries = undefined
    return runningStep
  }

  // Work out the hints when the step is done, from all of its commands.
  const recordStepFailure = (stepRecord: StepRecord, _error: Error) => {
    const error = mask(_error)
    const hints = getFailureHints(hostRecord.target, hostOptions, getStepCommands(stepRecord))
    hostRecord.failure = { kind: "step", stepRecord, error: keepError(error), hints }
  }

  // Fail a step that starts while another is running, because a step's functions use the tools they are given.
  // This also catches steps run at once with `Promise.all`.
  const startStep = <K extends StepKind>(_stepName: string, kind: K): Result<StartedStep<K>> => {
    // Mask the name, because a read step's name is its command.
    const stepName = mask(_stepName)
    const { runningStep } = hostRecord
    if (runningStep) {
      const { name, kind: runningKind } = runningStep
      return err(`'${kind}' can't run while ${runningKind} step '${name}' is running`, undefined)
    }

    const createStepOfKind = STEP_CREATORS[kind]
    const { stepRecord, stepRecorder, getRunningEntries, toFinishedStepRecord } = createStepOfKind(stepName, kind, mask)
    hostRecord.runningStep = stepRecord
    getRunningStepEntries = getRunningEntries

    const finishStep = (status: StepStatusOf<K>) => {
      endStep()
      // Fail the step when the host failed while it ran, because the script may have caught the failure, like a failed
      // `exec` in a fix. It still fails the host, and it belongs to this step.
      // Pass the host's own error, because there's no new one, and the keep rule leaves it as it is.
      if (hostRecord.failure) recordStepFailure(stepRecord, hostRecord.failure.error)
      else hostRecord.entries.push(toFinishedStepRecord(status))
    }

    return { stepRecord, stepRecorder, finishStep }
  }

  const failStep = (error: Error) => {
    const stepRecord = endStep()
    if (stepRecord) recordStepFailure(stepRecord, error)
  }

  const recordLog = (logKind: LogKind, _text: string) => {
    const text = mask(_text)
    const { runningStep } = hostRecord
    if (!runningStep) {
      hostRecord.entries.push({ kind: "hostLog", logKind, text })
      return
    }

    const stepLogRecord: StepLogRecord = { kind: "stepLog", logKind, text }
    getRunningStepEntries?.()?.push(stepLogRecord)
  }

  const getFailure = () => hostRecord.failure?.error

  return {
    getFailure,
    recordFailure,
    recordLog,
    getStepShells,
    startStep,
    failStep,
  }
}
