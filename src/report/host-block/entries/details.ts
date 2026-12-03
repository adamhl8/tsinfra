import { isDeepEqual, uniqueWith } from "remeda"

import type { FailureHint } from "#core/recorder/failure-hints.ts"
import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { FinishedStepRecord, StepRecord } from "#core/recorder/records/step.ts"
import type { ComparisonValues } from "#core/session/step.ts"
import type { Detail } from "#report/host-block.ts"
import { toPreparationCommandsDetail, toStepCommandsDetails } from "#report/host-block/entries/details/commands.ts"
import { toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"
import { toFailureValuesDetails } from "#report/host-block/entries/details/failure-values.ts"
import { toStepLogsDetails } from "#report/host-block/entries/details/step-logs.ts"
import { toStepOptionsDetails } from "#report/host-block/entries/details/step-options.ts"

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

/** Returns a failure's hints, which show last under its error. */
export const toHintDetails = (hints: FailureHint[]): Detail[] => hints.map((hint) => ({ kind: "hint", hint, from: 0 }))

/**
 * Returns a finished step's details: its options, how a changed step's value would change, any warnings, its step logs,
 * then its commands.
 */
export const toStepDetails = (stepRecord: FinishedStepRecord): Detail[] => {
  const { status } = stepRecord
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  const stepCommandsDetails = toStepCommandsDetails(stepRecord)

  if (status === "waiting") return [...stepOptionsDetails, ...stepCommandsDetails]

  const values = stepRecord.status === "changed" ? stepRecord.before?.comparison?.values : undefined
  // Show how a changed step's value would change, when its name doesn't already say.
  const showsChange = values !== undefined && SHOWS_CHANGE_DETAILS[values.kind]
  const changeDetails = showsChange ? toComparisonValuesDetails(values, stepRecord.kind, 0) : []
  const stepWarningDetails = toStepWarningDetails(stepRecord)
  const stepLogsDetails = toStepLogsDetails(stepRecord)
  return [...stepOptionsDetails, ...changeDetails, ...stepWarningDetails, ...stepLogsDetails, ...stepCommandsDetails]
}

/**
 * Returns what a failed step shows under its error, before any hints: its options, what it found, its warnings, its
 * step logs, and its commands. Keeps the warnings and the step logs, because the step found them before it failed.
 */
export const toStepFailureDetails = (stepRecord: StepRecord): Detail[] => {
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  // Look for values only on a converge step, because a direct step has no comparison.
  const failureValuesDetails = stepRecord.isConvergeStep ? toFailureValuesDetails(stepRecord) : []
  const stepWarningDetails = toStepWarningDetails(stepRecord)
  const stepLogsDetails = toStepLogsDetails(stepRecord)
  const stepCommandsDetails = toStepCommandsDetails(stepRecord)
  return [
    ...stepOptionsDetails,
    ...failureValuesDetails,
    ...stepWarningDetails,
    ...stepLogsDetails,
    ...stepCommandsDetails,
  ]
}

/**
 * Returns what a preparation failure shows under its error, before any hints: the commands preparation ran, so it shows
 * how far preparation got. A host that was prepared lists none, because the same commands would repeat in every block.
 */
export const toPreparationFailureDetails = (preparationCommands: CommandRecord[]): Detail[] =>
  preparationCommands.length > 0 ? [toPreparationCommandsDetail(preparationCommands)] : []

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
