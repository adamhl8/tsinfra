import { findCause, isErr } from "ts-explicit-errors"

import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { ConvergeStepRecord, StepEntryRecord } from "#core/recorder/records/step.ts"
import type { CommandOutput } from "#core/transport.ts"
import { CommandExitError } from "#core/transport/command-exit-error.ts"
import type { Detail, FailedVerifyPhase, FailureOutput } from "#report/host-block.ts"
import { isYesOrNo } from "#report/host-block/entries/details/comparisons.ts"

/** Returns the detail for a failure output, or none when both its streams are blank. */
const toFailureOutputDetails = (failureOutput: FailureOutput): Detail[] => {
  const { stdout, stderr } = failureOutput
  const isBlank = stdout.trim() === "" && stderr.trim() === ""
  return isBlank ? [] : [{ kind: "failureOutput", failureOutput, from: 0 }]
}

/**
 * Returns what the failed command in `error`'s chain printed, or nothing when there's no such command. Leaves its text
 * out, because the error is already about it. Leaves out the stdout of a command tsinfra wrote, because it's data for
 * tsinfra's code.
 */
export const toCommandFailureOutputDetails = (error: Error): Detail[] => {
  const exitError = findCause(error, CommandExitError)
  if (!exitError) return []

  const { label, output } = exitError
  const stdout = label === undefined ? output.stdout : ""
  return toFailureOutputDetails({ command: undefined, stdout, stderr: output.stderr })
}

/** Returns what a command printed, or nothing for one that never finished or couldn't run. */
const getCommandOutput = ({ output }: CommandRecord): CommandOutput | undefined => (isErr(output) ? undefined : output)

/**
 * Returns the output that can explain why a step's verification failed, from the entries of one phase, the fix or the
 * last verify attempt. A phase with one command shows what that command printed, because it's clear what it relates to.
 * Leaves out its stdout unless `isStdoutShown`. A phase with several can't say which one matters, so it only gets a
 * note. A command tsinfra wrote itself never counts, because its code already handled what it printed.
 */
const toPhaseOutputDetails = (
  entries: StepEntryRecord[],
  phase: FailedVerifyPhase,
  isStdoutShown: boolean,
): Detail[] => {
  const commandRecords = entries.filter(
    (entry): entry is CommandRecord => entry.kind === "command" && entry.label === undefined,
  )

  if (commandRecords.length > 1) {
    const stderrs = commandRecords.map((commandRecord) => getCommandOutput(commandRecord)?.stderr ?? "")
    const hasStderr = stderrs.some((stderr) => stderr.trim() !== "")
    // Leave the note out from level 3, because each command's stderr shows under it there.
    return hasStderr ? [{ kind: "note", note: { kind: "commandsWroteStderr", phase }, from: 0, until: 2 }] : []
  }

  const [onlyCommandRecord] = commandRecords
  if (onlyCommandRecord === undefined) return []

  const output = getCommandOutput(onlyCommandRecord)
  if (output === undefined) return []

  const stdout = isStdoutShown ? output.stdout : ""
  return toFailureOutputDetails({ command: onlyCommandRecord.cmd, stdout, stderr: output.stderr })
}

/**
 * Returns the output that can explain why a step's verification failed, from the fix and the last verify attempt.
 * Leaves out the check before the fix, because it ran earlier, so it can't explain the state the verify phase ended
 * on.
 */
export const toVerifyFailureOutputDetails = (stepRecord: ConvergeStepRecord): Detail[] => {
  const { fix, verify } = stepRecord
  const lastVerifyCheck = verify.at(-1)
  const lastComparison = lastVerifyCheck?.comparison
  if (!lastVerifyCheck || !lastComparison || lastComparison.inSync) return []

  // Show the check's stdout only for a yes or no, because any other values already show what the check found.
  const isCheckStdoutShown = isYesOrNo(lastComparison.values)
  return [
    ...toPhaseOutputDetails(fix ?? [], "fix", true),
    ...toPhaseOutputDetails(lastVerifyCheck.entries, "verify", isCheckStdoutShown),
  ]
}
