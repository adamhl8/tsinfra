import type { FinishedStepRecord } from "#core/recorder/records/step.ts"
import type { ComparisonValues } from "#core/session/step.ts"
import type { Detail } from "#report/host-block.ts"
import { toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"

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

/** Returns how a changed step's value would change, from level 0, when its name doesn't already say. */
export const toChangeValuesDetails = (stepRecord: FinishedStepRecord): Detail[] => {
  const values = stepRecord.status === "changed" ? stepRecord.check?.comparison?.values : undefined
  if (values === undefined || !SHOWS_CHANGE_DETAILS[values.kind]) return []

  return toComparisonValuesDetails(values, stepRecord.kind, 0)
}
