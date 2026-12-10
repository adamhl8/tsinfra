import type { StepRecord } from "#core/recorder/records/step.ts"
import { toMilliseconds } from "#core/utils.ts"
import type { Detail } from "#report/host-block.ts"
import type { Verbosity } from "#report/verbosity.ts"

/**
 * Returns a note saying how many verify attempts a converge step made, and over how long, when it made more than one.
 * Counts every attempt, the ones the commands leave out included.
 */
export const toVerifyAttemptsNoteDetails = (stepRecord: StepRecord, from: Verbosity): Detail[] => {
  if (!stepRecord.isConvergeStep) return []

  const { verify } = stepRecord
  const [firstCheck] = verify
  const lastCheck = verify.at(-1)
  if (verify.length < 2 || firstCheck === undefined || lastCheck === undefined) return []

  const span = toMilliseconds(lastCheck.startedAt - firstCheck.startedAt)
  return [{ kind: "note", note: { kind: "verifyAttempts", count: verify.length, span }, from }]
}
