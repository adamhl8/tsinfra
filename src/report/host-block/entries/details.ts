import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { FinishedStepRecord, StepRecord } from "#core/recorder/records/step.ts"
import type { Mode } from "#mode.ts"
import type { Detail } from "#report/host-block.ts"
import { toChangeValuesDetails } from "#report/host-block/entries/details/change-values.ts"
import { toCommandsDetail } from "#report/host-block/entries/details/commands.ts"
import { toFailureValuesDetails } from "#report/host-block/entries/details/failure-values.ts"
import { toPromptDetails } from "#report/host-block/entries/details/prompt.ts"
import { toStepEntriesDetails } from "#report/host-block/entries/details/step-entries.ts"
import { toStepOptionsDetails } from "#report/host-block/entries/details/step-options.ts"
import { toStepWarningDetails } from "#report/host-block/entries/details/step-warning.ts"
import { toVerifyAttemptsNoteDetails } from "#report/host-block/entries/details/verify-attempts.ts"

/**
 * Returns a finished step's details: its prompt, its options, how a changed step's value would change, any warnings, a
 * note on its verify attempts, its step logs, then its commands.
 */
export const toStepDetails = (stepRecord: FinishedStepRecord, mode: Mode): Detail[] => {
  const { status } = stepRecord
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  const stepEntriesDetails = toStepEntriesDetails(stepRecord)

  if (status === "waiting") return [...stepOptionsDetails, ...stepEntriesDetails]

  // Treat a finished step's prompt as over in `apply`, because the report prints after it.
  const promptDetails = toPromptDetails(stepRecord, mode === "apply")
  const changeValuesDetails = toChangeValuesDetails(stepRecord)
  const stepWarningDetails = toStepWarningDetails(stepRecord)
  // Show how many verify attempts the step made from level 1, because a step that matched in the end needs no explaining.
  const verifyAttemptsNoteDetails = toVerifyAttemptsNoteDetails(stepRecord, 1)
  return [
    ...promptDetails,
    ...stepOptionsDetails,
    ...changeValuesDetails,
    ...stepWarningDetails,
    ...verifyAttemptsNoteDetails,
    ...stepEntriesDetails,
  ]
}

/**
 * Returns what a failed step shows under its error, before any hints: its prompt, its options, what it found, its
 * warnings, a note on its verify attempts, its step logs, and its commands. Keeps the warnings and the step logs,
 * because the step found them before it failed.
 */
export const toStepFailureDetails = (stepRecord: StepRecord): Detail[] => {
  // Treat a failed step's prompt as still ahead, because its change stays open, so the next apply prompts again.
  const promptDetails = toPromptDetails(stepRecord, false)
  const stepOptionsDetails = toStepOptionsDetails(stepRecord)
  // Look for values only on a converge step, because a direct step has no comparison.
  const failureValuesDetails = stepRecord.isConvergeStep ? toFailureValuesDetails(stepRecord) : []
  const stepWarningDetails = toStepWarningDetails(stepRecord)
  // Show how many verify attempts the step made at every level, because the error doesn't say the step waited.
  const verifyAttemptsNoteDetails = toVerifyAttemptsNoteDetails(stepRecord, 0)
  const stepEntriesDetails = toStepEntriesDetails(stepRecord)
  return [
    ...promptDetails,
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
