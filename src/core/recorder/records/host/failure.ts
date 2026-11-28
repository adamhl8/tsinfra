import type { FailureHint } from "#core/recorder/failure-hints.ts"
import type { StepRecord } from "#core/recorder/records/step.ts"

/** A host's failure: one that no step owns, or a step's. */
export type HostFailureRecord = UnownedFailureRecord | StepFailureRecord

/** A failure no step owns: one from preparation, or one the session recorded outside any step. */
export type UnownedFailureRecord = PreparationFailureRecord | SessionFailureRecord

/** A failure while the host was prepared, before its script ran. */
interface PreparationFailureRecord extends BaseHostFailureRecord {
  kind: "preparation"
}

/**
 * A failure the session recorded outside any step: one the host function threw, for `host fn`, or one from closing the
 * open changes in the host's saved state after the host function finished, for `saved state`.
 */
interface SessionFailureRecord extends BaseHostFailureRecord {
  kind: "host fn" | "saved state"
}

/** The kinds of failure the session records outside any step. */
export type SessionFailureKind = SessionFailureRecord["kind"]

/** A step's failure, with the record of the step that failed. */
interface StepFailureRecord extends BaseHostFailureRecord {
  kind: "step"
  stepRecord: StepRecord
}

interface BaseHostFailureRecord {
  error: Error
  /** How to fix the failure, which the report shows under it. */
  hints: FailureHint[]
}
