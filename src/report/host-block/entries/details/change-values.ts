import type { FinishedStepRecord } from "#core/recorder/records/step.ts"
import type { Detail } from "#report/host-block.ts"
import { isYesOrNo, toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"

/** Returns how a changed step's value would change, from level 0, when its name doesn't already say. */
export const toChangeValuesDetails = (stepRecord: FinishedStepRecord): Detail[] => {
  const values = stepRecord.status === "changed" ? stepRecord.check?.comparison?.values : undefined
  // Show nothing for a yes or no, because the step's name already says what each one means.
  if (values === undefined || isYesOrNo(values)) return []

  return toComparisonValuesDetails(values, stepRecord.kind, 0)
}
