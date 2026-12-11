import type { Mask } from "#core/recorder/masking.ts"
import type { CheckRecord, StepEntryRecord } from "#core/recorder/records/step.ts"
import { createConvergeStepRecord } from "#core/recorder/records/step.ts"
import type { CreatedStep, StepRecorder } from "#core/recorder/session-recorder/step-recorder.ts"
import { createStepRecorder } from "#core/recorder/session-recorder/step-recorder.ts"
import type { CheckPhase, Comparison } from "#core/session/handlers/shared/converge.ts"
import type { ConvergeStepKind, ConvergeStepStatus } from "#core/session/step.ts"
import type { Milliseconds } from "#core/utils.ts"

/** What a converge step's code records through: what every step records, and its checks, its fix, and what it waited on. */
export interface ConvergeStepRecorder extends StepRecorder {
  /**
   * Records a new check, as the check before the fix or the next check after it, and records the commands and logs that
   * follow in it.
   */
  startCheck: (phase: CheckPhase) => void
  /** Records the commands and logs that follow in the fix. */
  startFix: () => void
  /** Records what the running check found. */
  recordComparison: (comparison: Comparison) => void
  /** Records the names of the needed steps the step waited on. */
  recordWaitingOn: (stepNames: string[]) => void
  /** Records how long the verify phase took, once it waited. */
  recordVerifyDuration: (verifyDuration: Milliseconds) => void
}

/**
 * Creates a converge step, whose commands and logs go in the check or the fix that's running. Nothing is running until
 * `converge` starts the check before the fix, because a converge step's handler runs no command before it.
 */
export const createConvergeStep = (
  stepName: string,
  kind: ConvergeStepKind,
  mask: Mask,
): CreatedStep<ConvergeStepRecorder, ConvergeStepStatus> => {
  const stepRecord = createConvergeStepRecord(stepName, kind)
  let runningEntries: StepEntryRecord[] | undefined
  let runningCheck: CheckRecord | undefined

  const stepRecorder: ConvergeStepRecorder = {
    ...createStepRecorder(stepRecord, mask),
    startCheck: (phase) => {
      const checkRecord: CheckRecord = { entries: [], comparison: undefined }
      if (phase === "check") stepRecord.check = checkRecord
      else stepRecord.verify.push(checkRecord)
      runningCheck = checkRecord
      runningEntries = checkRecord.entries
    },
    startFix: () => {
      stepRecord.fix = []
      runningCheck = undefined
      runningEntries = stepRecord.fix
    },
    recordComparison: (_comparison) => {
      const comparison = mask(_comparison)
      if (runningCheck) runningCheck.comparison = comparison
    },
    recordWaitingOn: (_stepNames) => {
      stepRecord.waitingOn = mask(_stepNames)
    },
    recordVerifyDuration: (verifyDuration) => {
      stepRecord.verifyDuration = verifyDuration
    },
  }

  return {
    stepRecord,
    stepRecorder,
    getRunningEntries: () => runningEntries,
    toFinishedStepRecord: (status) => ({ ...stepRecord, status }),
  }
}
