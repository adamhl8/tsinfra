import { stylePlain, styleWarning } from "#styles.ts"

/**
 * Formats the label before a step's prompt with its colon, like `will prompt:`, in the warning color, because a prompt
 * needs the person's attention the way a warning does.
 */
export const promptLabelElement = (word: string): string => styleWarning(`${word}:`)

/** Formats a line of a step's prompt in the terminal's own color, because it's the script's own words. */
export const promptTextElement = (line: string): string => stylePlain(line)
