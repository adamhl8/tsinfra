import { styleItalic, styleMuted, styleWarning } from "#styles.ts"

/** Formats tsinfra's own aside, like "empty script" or a note in place of a diff, muted and italic. */
export const noteElement = (text: string): string => styleItalic(styleMuted(text))

/** Formats how to fix a failure in the warning color, italic because it has no label to set it apart. */
export const hintElement = (text: string): string => styleItalic(styleWarning(text))

/**
 * Formats the request to report a value tsinfra has no name for, in the warning color, italic because it has no label.
 * It looks like a hint by choice, so either can change alone.
 */
export const reportRequestElement = (text: string): string => styleItalic(styleWarning(text))

/** Formats the label that starts a warning with its colon, like `warning:`, in the warning color. */
export const warningLabelElement = (name: string): string => styleWarning(`${name}:`)

/** Formats the reminder that `plan` checked steps after a change without it, muted so the host lines stay the focus. */
export const planReminderElement = (text: string): string => styleMuted(text)
