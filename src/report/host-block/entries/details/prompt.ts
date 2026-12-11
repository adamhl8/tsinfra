import type { StepRecord } from "#core/recorder/records/step.ts"
import type { Detail } from "#report/host-block.ts"

/** Returns the detail of a step's prompt, when it has one, which shows first, from level 0. */
export const toPromptDetails = (stepRecord: StepRecord): Detail[] => {
  const { prompt } = stepRecord
  if (prompt === undefined) return []

  const { text, when } = prompt
  return [{ kind: "prompt", text, when, from: 0 }]
}
