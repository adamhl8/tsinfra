import type { PromptWhen } from "#core/recorder/records/step.ts"

/** The words for when a step's prompt reaches the person, which its label and the summary's count share. */
export const PROMPT_WORDS: Record<PromptWhen, string> = {
  willPrompt: "will prompt",
  mayPrompt: "may prompt",
  prompted: "prompted",
}
