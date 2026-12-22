import type { StepRecord } from "#core/recorder/records/step.ts"
import type { Detail } from "#report/host-block.ts"
import { OPTIONS_LEVEL, toOptions } from "#report/host-block/options.ts"

/** Returns the options the step set that the report shows, as one detail, or none when it set none. */
export const toStepOptionsDetails = (stepRecord: StepRecord): Detail[] => {
  const stepOptions = toOptions(stepRecord.options)
  return stepOptions.length > 0 ? [{ kind: "stepOptions", stepOptions, from: OPTIONS_LEVEL }] : []
}
