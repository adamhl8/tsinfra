import { isDeepEqual, uniqueWith } from "remeda"

import type { FailureHint } from "#core/recorder/failure-hints.ts"
import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { FinishedStepRecord, StepRecord } from "#core/recorder/records/step.ts"
import type { ComparisonValues } from "#core/session/step.ts"
import { toMilliseconds } from "#core/utils.ts"
import type { Detail } from "#report/host-block.ts"
import { toCommandsDetail } from "#report/host-block/entries/details/commands.ts"
import { toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"
import { toFailureValuesDetails } from "#report/host-block/entries/details/failure-values.ts"
import { toStepEntriesDetails } from "#report/host-block/entries/details/step-entries.ts"
import { toStepOptionsDetails } from "#report/host-block/entries/details/step-options.ts"
import type { Verbosity } from "#report/verbosity.ts"

// Show how a string, a list, a set, a record, a file, or a link would change, because the step's name doesn't say.
// An exit code or a boolean needs no details, because the name already says what yes and no mean.
const SHOWS_CHANGE_DETAILS: Record<ComparisonValues["kind"], boolean> = {
  exit: false,
  boolean: false,
  string: true,
  list: true,
  set: true,
  record: true,
  file: true,
  link: true,
}

/** Returns a step's warnings, which show after what it found, each distinct one once, in the order it was found. */
const toStepWarningDetails = (stepRecord: StepRecord): Detail[] =>
  uniqueWith(stepRecord.warnings, isDeepEqual).map((stepWarning) => ({ kind: "stepWarning", stepWarning, from: 0 }))

/**
 * Returns a note saying how many verify attempts a converge step made, and over how long, when it made more than one.
 * Counts every attempt, the ones the commands leave out included.
 */
const toVerifyAttemptsNoteDetails = (stepRecord: StepRecord, from: Verbosity): Detail[] => {
  if (!stepRecord.isConvergeStep) return []

  const { verify } = stepRecord
  const [firstCheck] = verify
  const lastCheck = verify.at(-1)
  if (verify.length < 2 || firstCheck === undefined || lastCheck === undefined) return []

  const span = toMilliseconds(lastCheck.startedAt - firstCheck.startedAt)
  return [{ kind: "note", note: { kind: "verifyAttempts", count: verify.length, span }, from }]
}

/** Returns a failure's hints, which show last under its error. */
export const toHintDetails = (hints: FailureHint[]): Detail[] => hints.map((hint) => ({ kind: "hint", hint, from: 0 }))

/**
 * Returns a finished step's details: its options, how a changed step's value would change, any warnings, a note on its
 * verify attempts, its step logs, then its commands.
 */
export const toStepDetails = (stepRecord: FinishedStepRecord): Detail[] => {
  const { status } = stepRecord
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  const stepEntriesDetails = toStepEntriesDetails(stepRecord)

  if (status === "waiting") return [...stepOptionsDetails, ...stepEntriesDetails]

  const values = stepRecord.status === "changed" ? stepRecord.check?.comparison?.values : undefined
  // Show how a changed step's value would change, when its name doesn't already say.
  const showsChange = values !== undefined && SHOWS_CHANGE_DETAILS[values.kind]
  const changeDetails = showsChange ? toComparisonValuesDetails(values, stepRecord.kind, 0) : []
  const stepWarningDetails = toStepWarningDetails(stepRecord)
  // Show how many verify attempts the step made from level 1, because a step that matched in the end needs no explaining.
  const verifyAttemptsNoteDetails = toVerifyAttemptsNoteDetails(stepRecord, 1)
  return [
    ...stepOptionsDetails,
    ...changeDetails,
    ...stepWarningDetails,
    ...verifyAttemptsNoteDetails,
    ...stepEntriesDetails,
  ]
}

/**
 * Returns what a failed step shows under its error, before any hints: its options, what it found, its warnings, a note
 * on its verify attempts, its step logs, and its commands. Keeps the warnings and the step logs, because the step found
 * them before it failed.
 */
export const toStepFailureDetails = (stepRecord: StepRecord): Detail[] => {
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  // Look for values only on a converge step, because a direct step has no comparison.
  const failureValuesDetails = stepRecord.isConvergeStep ? toFailureValuesDetails(stepRecord) : []
  const stepWarningDetails = toStepWarningDetails(stepRecord)
  // Show how many verify attempts the step made at every level, because the error doesn't say the step waited.
  const verifyAttemptsNoteDetails = toVerifyAttemptsNoteDetails(stepRecord, 0)
  const stepEntriesDetails = toStepEntriesDetails(stepRecord)
  return [
    ...stepOptionsDetails,
    ...failureValuesDetails,
    ...stepWarningDetails,
    ...verifyAttemptsNoteDetails,
    ...stepEntriesDetails,
  ]
}

/**
 * Returns what a preparation failure shows under its error, before any hints: the commands preparation ran, so it shows
 * how far preparation got. A host that was prepared lists none, because the same commands would repeat in every block.
 */
export const toPreparationFailureDetails = (preparationCommands: CommandRecord[]): Detail[] =>
  preparationCommands.length > 0 ? [toCommandsDetail(preparationCommands)] : []

/**
 * Returns what a host function failure shows under its error, before any hints: a note, because `host fn` alone doesn't
 * say it came from the script and not the host.
 */
export const toHostFunctionFailureDetails = (): Detail[] => [
  { kind: "note", note: { kind: "hostFunctionFailure" }, from: 0 },
]

/**
 * Returns what a saved state failure shows under its error, before any hints: a note, because the error says what
 * failed to close, not that every step ran or what the next apply does about it.
 */
export const toSavedStateFailureDetails = (): Detail[] => [
  { kind: "note", note: { kind: "savedStateFailure" }, from: 0 },
]
