import type { ConvergeStepRecord } from "#core/recorder/records/step.ts"
import type { Detail } from "#report/host-block.ts"
import { toComparisonValuesDetails } from "#report/host-block/entries/details/comparisons.ts"

/**
 * Returns the values a failed converge step found: its last verify attempt's, when its verification failed, or its
 * check's before that.
 */
export const toFailureValuesDetails = (stepRecord: ConvergeStepRecord): Detail[] => {
  const { kind, check, fix, verify } = stepRecord
  const lastComparison = verify.at(-1)?.comparison

  // Show nothing for a check that came back in sync, because values that match can't explain the failure.
  if (lastComparison) return lastComparison.inSync ? [] : toComparisonValuesDetails(lastComparison.values, kind, 0)

  const checkComparison = check?.comparison
  if (!checkComparison || checkComparison.inSync) return []

  // Show the state the check found only from level 1, because the error already says what went wrong.
  // Label it only once a fix started, because the fix may have changed what the check found.
  const checkValuesDetails = toComparisonValuesDetails(checkComparison.values, kind, 1)
  if (fix === undefined) return checkValuesDetails
  return [{ kind: "note", note: { kind: "valuesBeforeFix" }, from: 1 }, ...checkValuesDetails]
}
