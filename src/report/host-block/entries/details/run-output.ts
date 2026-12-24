import type { StepRecord } from "#core/recorder/records/step.ts"
import type { Detail } from "#report/host-block.ts"

/** Returns the detail of a run's output, when it has one, from level 0, whether or not the run failed. */
export const toRunOutputDetails = (stepRecord: StepRecord): Detail[] => {
  if (stepRecord.isConvergeStep) return []

  const { output } = stepRecord
  if (output === undefined) return []

  return [{ kind: "runOutput", output, from: 0 }]
}
