import type { Mask } from "#core/recorder/masking.ts"
import { createDirectStepRecord } from "#core/recorder/records/step.ts"
import type { CreatedStep, StepRecorder } from "#core/recorder/session-recorder/step-recorder.ts"
import { createStepRecorder } from "#core/recorder/session-recorder/step-recorder.ts"
import type { DirectStepStatus } from "#core/session/step.ts"

/** What a run's code records through: what every step records, and the run's output. */
export interface RunStepRecorder extends StepRecorder {
  /** Records the run's output, masked. The handler calls it right after the command, so a later failure can't lose it. */
  recordOutput: (output: string) => void
}

/** Creates a run, a direct step that can record its output. */
export const createRunStep = (
  stepName: string,
  kind: "run",
  mask: Mask,
): CreatedStep<RunStepRecorder, DirectStepStatus> => {
  const stepRecord = createDirectStepRecord(stepName, kind)

  const stepRecorder: RunStepRecorder = {
    ...createStepRecorder(stepRecord, mask),
    recordOutput: (_output) => {
      stepRecord.output = mask(_output)
    },
  }

  return {
    stepRecord,
    stepRecorder,
    getRunningEntries: () => stepRecord.entries,
    toFinishedStepRecord: (status) => ({ ...stepRecord, status }),
  }
}
