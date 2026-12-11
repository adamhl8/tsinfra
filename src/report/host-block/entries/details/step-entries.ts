import { firstBy, isDeepEqual, takeWhile } from "remeda"

import type { CheckRecord, StepEntryRecord, StepLogRecord, StepRecord } from "#core/recorder/records/step.ts"
import { getStepCommands, getStepEntries } from "#core/recorder/records/step.ts"
import type { StepNamedBy } from "#core/session/step.ts"
import { getNamedBy } from "#core/session/step.ts"
import type { Detail, StepEntries, StepEntry, StepLog, VerifyAttempt } from "#report/host-block.ts"
import {
  COMMANDS_LEVEL,
  OUTPUT_LEVEL,
  toCommand,
  toCommandOutputDetail,
} from "#report/host-block/entries/details/commands.ts"
import { LOG_KIND_LEVELS } from "#report/host-block/entries/log.ts"
import type { Verbosity } from "#report/verbosity.ts"

// Show the step logs as rows under the step up to the level before the commands, because from there they show among
// the commands.
const STEP_LOG_ROWS_UNTIL: Verbosity = 1

// List no commands for a step named by its command, because its name already shows it.
const LISTS_COMMANDS: Record<StepNamedBy, boolean> = {
  command: false,
  path: true,
  name: true,
}

/** Returns a step log at its kind's level. */
const toStepLog = (stepLogRecord: StepLogRecord): StepLog => {
  const { logKind, text } = stepLogRecord
  return { kind: "stepLog", logKind, text, from: LOG_KIND_LEVELS[logKind] }
}

/** Returns one of a step's entries as a command or a step log. */
const toStepEntry = (stepEntryRecord: StepEntryRecord): StepEntry =>
  stepEntryRecord.kind === "command" ? toCommand(stepEntryRecord) : toStepLog(stepEntryRecord)

/**
 * Returns a step's logs as rows under the step, or none when it logged none. The detail shows from the lowest level any
 * of its logs shows from, until the step entries detail shows them among the commands.
 */
const toStepLogsDetails = (stepLogs: StepLog[]): Detail[] => {
  const lowestLevelLog = firstBy(stepLogs, ({ from }) => from)
  if (lowestLevelLog === undefined) return []

  return [{ kind: "stepLogs", stepLogs, from: lowestLevelLog.from, until: STEP_LOG_ROWS_UNTIL }]
}

/**
 * Reports whether the check after the fix at `index` matches the check before it, so its attempt can be left out.
 * Compares only the entries, because they're all an attempt shows among the commands. Never leaves out the last check,
 * because it's the one that decided the step, and its number says how many attempts there were.
 */
const isRepeatedCheck = (verifyChecks: CheckRecord[], index: number): boolean => {
  const verifyCheck = verifyChecks[index]
  const previousCheck = verifyChecks[index - 1]
  const isLastCheck = index === verifyChecks.length - 1
  return (
    verifyCheck !== undefined
    && previousCheck !== undefined
    && !isLastCheck
    && isDeepEqual(verifyCheck.entries, previousCheck.entries)
  )
}

/**
 * Returns a converge step's checks after the fix as attempts, each numbered when there were several, and each with how
 * many repeated attempts after it were left out.
 */
const toVerifyAttempts = (verifyChecks: CheckRecord[]): VerifyAttempt[] => {
  // Number the attempts from the record, so a check that ran nothing keeps its place in the count.
  const isNumbered = verifyChecks.length > 1
  const isRepeated = verifyChecks.map((_, index) => isRepeatedCheck(verifyChecks, index))
  return verifyChecks.flatMap((verifyCheck, index): VerifyAttempt[] => {
    // Leave out an attempt with no entries, because it has nothing to show.
    // Leave out a repeated attempt too, because the attempt before it shows the same entries.
    if (verifyCheck.entries.length === 0 || isRepeated[index] === true) return []

    const number = isNumbered ? index + 1 : undefined
    const entries = verifyCheck.entries.map((entry) => toStepEntry(entry))
    // Count the left-out attempts that follow this one, so they show as one line after it.
    const repeatCount = takeWhile(isRepeated.slice(index + 1), Boolean).length
    return [{ number, entries, repeatCount }]
  })
}

/** Returns a step's entries in its record's shape: a converge step's by phase, or a direct step's in order. */
const toStepEntries = (stepRecord: StepRecord): StepEntries => {
  if (!stepRecord.isConvergeStep) {
    const entries = stepRecord.entries.map((entry) => toStepEntry(entry))
    return { isConvergeStep: false, entries }
  }

  const check = (stepRecord.check?.entries ?? []).map((entry) => toStepEntry(entry))
  const fix = (stepRecord.fix ?? []).map((entry) => toStepEntry(entry))
  const verify = toVerifyAttempts(stepRecord.verify)
  return { isConvergeStep: true, check, fix, verify }
}

/**
 * Returns the details of a step's entries: its step logs as rows under the step, then its entries, with the same logs
 * among its commands. Only one of the two shows at any level. A read or inspect step lists no commands, so it gets what
 * its one command printed instead, from level 3.
 */
export const toStepEntriesDetails = (stepRecord: StepRecord): Detail[] => {
  if (!LISTS_COMMANDS[getNamedBy(stepRecord.kind)]) {
    const outputs = getStepCommands(stepRecord).flatMap(({ output }) => (output === undefined ? [] : [output]))
    return outputs.map((output) => ({
      kind: "commandOutput",
      output: toCommandOutputDetail(output),
      from: OUTPUT_LEVEL,
    }))
  }

  const stepEntryRecords = getStepEntries(stepRecord)
  if (stepEntryRecords.length === 0) return []

  const stepLogs = stepEntryRecords.flatMap((entry) => (entry.kind === "stepLog" ? [toStepLog(entry)] : []))
  const stepEntries = toStepEntries(stepRecord)
  return [...toStepLogsDetails(stepLogs), { kind: "stepEntries", stepEntries, from: COMMANDS_LEVEL }]
}
