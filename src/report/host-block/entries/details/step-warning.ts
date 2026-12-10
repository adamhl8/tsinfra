import { isDeepEqual, uniqueWith } from "remeda"

import type { StepRecord } from "#core/recorder/records/step.ts"
import type { Detail } from "#report/host-block.ts"

/** Returns a step's warnings, which show after what it found, each distinct one once, in the order it was found. */
export const toStepWarningDetails = (stepRecord: StepRecord): Detail[] =>
  uniqueWith(stepRecord.warnings, isDeepEqual).map((stepWarning) => ({ kind: "stepWarning", stepWarning, from: 0 }))
