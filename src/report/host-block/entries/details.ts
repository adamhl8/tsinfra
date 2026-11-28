import type { FailureHint } from "#core/recorder/failure-hints.ts"
import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { FinishedStepRecord, StepRecord } from "#core/recorder/records/step.ts"
import type { ComparisonValues } from "#core/session/step.ts"
import type { Detail } from "#report/host-block.ts"
import { toCommandsDetail, toStepCommandsDetails } from "#report/host-block/entries/details/commands.ts"
import { toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"
import { toStepFailureValuesDetails } from "#report/host-block/entries/details/step-failure.ts"
import { toStepMessagesDetails } from "#report/host-block/entries/details/step-messages.ts"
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

/** Returns a finished step's warnings. It takes only a finished step, because a failed step's error comes first. */
const toStepWarningDetails = (stepRecord: FinishedStepRecord): Detail[] =>
  stepRecord.warnings.map((stepWarning) => ({ kind: "stepWarning", stepWarning, from: 0 }))

/** Returns a failure's hints, which show last under its error. */
export const toHintDetails = (hints: FailureHint[]): Detail[] => hints.map((hint) => ({ kind: "hint", hint, from: 0 }))

/**
 * Returns a finished step's details: its options, how a changed step's value would change, any warnings, its step
 * messages, then its commands.
 */
export const toStepDetails = (stepRecord: FinishedStepRecord): Detail[] => {
  const { status, comparisons } = stepRecord
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  const stepCommandsDetails = toStepCommandsDetails(stepRecord)

  if (status === "waiting") return [...stepOptionsDetails, ...stepCommandsDetails]

  const values = comparisons.before?.values
  // Show how a changed step's value would change, when its name doesn't already say.
  const showsChange = status === "changed" && values !== undefined && SHOWS_CHANGE_DETAILS[values.kind]
  const changeDetails = showsChange ? toComparisonValuesDetails(values, stepRecord.kind, 0) : []
  const stepWarningDetails = toStepWarningDetails(stepRecord)
  const stepMessagesDetails = toStepMessagesDetails(stepRecord)
  return [
    ...stepOptionsDetails,
    ...changeDetails,
    ...stepWarningDetails,
    ...stepMessagesDetails,
    ...stepCommandsDetails,
  ]
}

/**
 * Returns what a failed step shows under its error, before any hints: its options, what it found, its step messages,
 * and its commands. Keeps the step messages, because they're the script's own words and often explain the failure.
 */
export const toStepFailureDetails = (stepRecord: StepRecord): Detail[] => {
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  const stepFailureValuesDetails = toStepFailureValuesDetails(stepRecord)
  const stepMessagesDetails = toStepMessagesDetails(stepRecord)
  const stepCommandsDetails = toStepCommandsDetails(stepRecord)
  return [...stepOptionsDetails, ...stepFailureValuesDetails, ...stepMessagesDetails, ...stepCommandsDetails]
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
