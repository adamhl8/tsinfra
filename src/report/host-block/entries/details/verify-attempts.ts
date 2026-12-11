import type { StepRecord } from "#core/recorder/records/step.ts"
import type { Detail } from "#report/host-block.ts"
import type { Verbosity } from "#report/verbosity.ts"

/**
 * Returns a note saying how many verify attempts a converge step made and how long its verify phase took, when it
 * waited. Counts every attempt, the ones the commands leave out included.
 */
export const toVerifyAttemptsNoteDetails = (stepRecord: StepRecord, from: Verbosity): Detail[] => {
  if (!stepRecord.isConvergeStep) return []

  const { verify, verifyDuration } = stepRecord
  if (verifyDuration === undefined) return []

  return [{ kind: "note", note: { kind: "verifyAttempts", count: verify.length, duration: verifyDuration }, from }]
}
