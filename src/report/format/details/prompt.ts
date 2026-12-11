import type { PromptWhen } from "#core/recorder/records/step.ts"
import { promptLabelElement, promptTextElement } from "#report/format/elements/prompt.ts"
import { layoutRowsInOwnColumn } from "#report/format/layout.ts"
import { PROMPT_WORDS } from "#report/format/prompt.ts"
import { splitLines } from "#report/utils.ts"

/**
 * Formats a step's prompt after its label, like `will prompt: Turn on Full Disk Access.`, in a column of its own, so
 * its later lines go under its first and a long label doesn't push the entry's other values right.
 */
export const formatPrompt = (text: string, when: PromptWhen): string[] => {
  const label = `${promptLabelElement(PROMPT_WORDS[when])} `
  const valueLines = splitLines(text).map((line) => promptTextElement(line))
  return layoutRowsInOwnColumn([{ kind: "value", label, valueLines }])
}
