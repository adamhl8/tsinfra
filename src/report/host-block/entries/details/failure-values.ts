import { isErr } from "ts-explicit-errors"

import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { ConvergeStepRecord, StepEntryRecord } from "#core/recorder/records/step.ts"
import type { Detail, FailedVerifyPhase } from "#report/host-block.ts"
import { toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"

const getCommandStderr = (commandRecord: CommandRecord): string | undefined => {
  const { output } = commandRecord
  if (output === undefined || isErr(output)) return undefined

  return output.stderr.trim() || undefined
}

/**
 * Returns the stderr that can explain why a step's verification failed, from the entries of one phase, the fix or the
 * last verify attempt. A phase with one command shows that command's stderr, because it's clear what it relates to. A
 * phase with several can't say which one matters, so it only gets a note. A command tsinfra wrote itself never counts,
 * because its code already handled what it printed.
 */
const toPhaseStderrDetails = (entries: StepEntryRecord[], phase: FailedVerifyPhase): Detail[] => {
  const commandRecords = entries.filter(
    (entry): entry is CommandRecord => entry.kind === "command" && entry.label === undefined,
  )

  if (commandRecords.length > 1) {
    const hasStderr = commandRecords.some((commandRecord) => getCommandStderr(commandRecord) !== undefined)
    // Leave the note out from level 3, because each command's stderr shows under it there.
    return hasStderr ? [{ kind: "note", note: { kind: "commandsWroteStderr", phase }, from: 0, until: 2 }] : []
  }

  const [onlyCommandRecord] = commandRecords
  const stderr = onlyCommandRecord && getCommandStderr(onlyCommandRecord)
  return onlyCommandRecord && stderr ? [{ kind: "stderr", command: onlyCommandRecord.cmd, stderr, from: 0 }] : []
}

/**
 * Returns what a failed converge step found: the values its last verify attempt found and their stderr, when its
 * verification failed, or the values its check found before that.
 */
export const toFailureValuesDetails = (stepRecord: ConvergeStepRecord): Detail[] => {
  const { kind, check, fix, verify } = stepRecord
  const lastVerifyCheck = verify.at(-1)
  const lastComparison = lastVerifyCheck?.comparison

  if (lastVerifyCheck && lastComparison) {
    // Show nothing for a check that came back in sync, because a failure the script caught is what failed the step.
    if (lastComparison.inSync) return []

    // Look at what the fix did and what the last check saw, because the failure is about the state the verify phase
    // ended on. Leave out the check before the fix, because it ran earlier, so it can't explain that state.
    const stderrDetails = [
      ...toPhaseStderrDetails(fix ?? [], "fix"),
      ...toPhaseStderrDetails(lastVerifyCheck.entries, "verify"),
    ]
    return [...toComparisonValuesDetails(lastComparison.values, kind, 0), ...stderrDetails]
  }

  const checkComparison = check?.comparison
  if (!checkComparison || checkComparison.inSync) return []

  // Show the state the check found only from level 1, because the error already says what went wrong.
  // Label it only once a fix started, because the fix may have changed what the check found.
  const checkValuesDetails = toComparisonValuesDetails(checkComparison.values, kind, 1)
  if (fix === undefined) return checkValuesDetails
  return [{ kind: "note", note: { kind: "valuesBeforeFix" }, from: 1 }, ...checkValuesDetails]
}
