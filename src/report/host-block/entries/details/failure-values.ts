import { isErr } from "ts-explicit-errors"

import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { ConvergeStepRecord, StepEntryRecord } from "#core/recorder/records/step.ts"
import type { Detail, StillDiffersPhase } from "#report/host-block.ts"
import { toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"

const getCommandStderr = (commandRecord: CommandRecord): string | undefined => {
  const { output } = commandRecord
  if (output === undefined || isErr(output)) return undefined

  return output.stderr.trim() || undefined
}

/**
 * Returns the stderr that can explain a step that still differs, from the entries of one part, the fix or the last
 * check. A part with one command shows that command's stderr, because it's clear what it relates to. A part with
 * several can't say which one matters, so it only gets a note. A command tsinfra wrote itself never counts, because its
 * code already handled what it printed.
 */
const toPartStderrDetails = (entries: StepEntryRecord[], phase: StillDiffersPhase): Detail[] => {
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
 * Returns what a failed converge step found: the values that still differ after the fix and their stderr, or the values
 * before the fix.
 */
export const toFailureValuesDetails = (stepRecord: ConvergeStepRecord): Detail[] => {
  const { kind, before, fix, after } = stepRecord
  const lastCheck = after.at(-1)
  const lastComparison = lastCheck?.comparison

  if (lastCheck && lastComparison) {
    // Show nothing for a check that came back in sync, because a failure the script caught is what failed the step.
    if (lastComparison.inSync) return []

    // Look at what the fix did and what the last check saw, because the failure is about the state after the fix.
    // Leave out the check before the fix, because it ran earlier, so it can't explain that state.
    const stderrDetails = [...toPartStderrDetails(fix, "fix"), ...toPartStderrDetails(lastCheck.entries, "after")]
    return [...toComparisonValuesDetails(lastComparison.values, kind, 0), ...stderrDetails]
  }

  const beforeComparison = before?.comparison
  // Show the state from before the fix only from level 1, because the error already says what went wrong.
  // Label it, because it may no longer be true.
  if (beforeComparison && !beforeComparison.inSync) {
    return [
      { kind: "note", note: { kind: "valuesBeforeFix" }, from: 1 },
      ...toComparisonValuesDetails(beforeComparison.values, kind, 1),
    ]
  }

  return []
}
