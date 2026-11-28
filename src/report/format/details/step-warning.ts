import type { StepWarningRecord } from "#core/recorder/records/step.ts"
import { warningLabelElement } from "#report/format/elements/asides.ts"
import { warningValueElement } from "#report/format/elements/values.ts"

// Point each warning's words at the value it's about, which follows them.
const STEP_WARNING_WORDS: Record<StepWarningRecord["kind"], string> = {
  missingTarget: "nothing exists at target ->",
}

/**
 * Formats a warning, like `warning: nothing exists at target -> /x`, with the value it's about after its words. Leaves
 * the words unstyled, so they read like the rest of the details.
 */
export const formatStepWarning = (warning: StepWarningRecord): string =>
  `${warningLabelElement("warning")} ${STEP_WARNING_WORDS[warning.kind]} ${warningValueElement(warning.target)}`
