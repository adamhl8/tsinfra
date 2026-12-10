import type { PromptRecord, StepRecord } from "#core/recorder/records/step.ts"
import type { Detail, PromptWhen } from "#report/host-block.ts"

/**
 * Returns when a step's prompt reaches the person: already once it's over, or ahead, maybe only if the fix isn't
 * enough.
 */
const getPromptWhen = (prompt: PromptRecord, isPromptOver: boolean): PromptWhen => {
  if (isPromptOver) return "prompted"
  return prompt.dependsOnFix ? "mayPrompt" : "willPrompt"
}

/** Returns the detail of a step's prompt, when it has one, which shows first, from level 0. */
export const toPromptDetails = (stepRecord: StepRecord, isPromptOver: boolean): Detail[] => {
  const { prompt } = stepRecord
  if (prompt === undefined) return []

  const when = getPromptWhen(prompt, isPromptOver)
  return [{ kind: "prompt", text: prompt.text, when, from: 0 }]
}
