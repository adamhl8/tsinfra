import type { Mask } from "#core/recorder/masking.ts"
import { toOptionsRecord } from "#core/recorder/records/options.ts"
import type {
  FinishedStepRecord,
  PromptRecord,
  StepEntryRecord,
  StepRecord,
  StepWarningRecord,
} from "#core/recorder/records/step.ts"
import { createDirectStepRecord } from "#core/recorder/records/step.ts"
import type { RecordableStepOptions, StepOptionsToRecord } from "#core/recorder/records/step/options.ts"
import type { DirectStepKind, DirectStepStatus, StepStatus } from "#core/session/step.ts"

/** What a step's code records through, on its own step, where it finds something. */
export interface StepRecorder {
  /**
   * Records `options` on the step, after any it already has, masked, and leaves out each one at its default. Records an
   * option like `input` as its stand-in. A step's handler calls it right after validating its options, so a failure
   * can't lose them.
   */
  recordOptions: (options: StepOptionsToRecord) => void
  /**
   * Records `warning` on the step, masked. Code records a warning each time it finds one, like a comparison that runs
   * before and after the fix.
   */
  recordWarning: (warning: StepWarningRecord) => void
  /**
   * Records what the step prompts a person to do, masked, where it decides to prompt, before it prompts. Returns the
   * prompt's text as recorded, so the terminal shows it masked too.
   */
  recordPrompt: (prompt: PromptRecord) => string
}

/**
 * A new step: its record, the recorder its code records through, the entries its next command or log goes in, which the
 * session recorder records because neither comes through the step's code, and its record once it finishes with
 * `status`.
 */
export interface CreatedStep<R extends StepRecorder, S extends StepStatus> {
  stepRecord: StepRecord
  stepRecorder: R
  getRunningEntries: () => StepEntryRecord[] | undefined
  toFinishedStepRecord: (status: S) => FinishedStepRecord
}

/** Returns a recorder that records options, warnings, and a prompt on `stepRecord`, masked. */
export const createStepRecorder = (stepRecord: StepRecord, mask: Mask): StepRecorder => ({
  recordOptions: (_options) => {
    const options = mask(toOptionsRecord<RecordableStepOptions>(_options))
    stepRecord.options = { ...stepRecord.options, ...options }
  },
  recordWarning: (_warning) => {
    const warning = mask(_warning)
    stepRecord.warnings.push(warning)
  },
  recordPrompt: (_prompt) => {
    const prompt = mask(_prompt)
    stepRecord.prompt = prompt
    return prompt.text
  },
})

/** Creates a direct step, whose commands and logs all go in its one list of entries. */
export const createDirectStep = (
  stepName: string,
  kind: DirectStepKind,
  mask: Mask,
): CreatedStep<StepRecorder, DirectStepStatus> => {
  const stepRecord = createDirectStepRecord(stepName, kind)
  return {
    stepRecord,
    stepRecorder: createStepRecorder(stepRecord, mask),
    getRunningEntries: () => stepRecord.entries,
    toFinishedStepRecord: (status) => ({ ...stepRecord, status }),
  }
}
