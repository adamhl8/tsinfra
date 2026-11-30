import type { LogKind } from "#core/session/handlers/log.ts"
import type { Style } from "#styles.ts"
import { styleMuted, stylePlain, styleWarning } from "#styles.ts"

// Color a warning like a step's warning, so it stands out, and dim an info, so it reads as background.
const LOG_KIND_STYLES: Record<LogKind, Style> = {
  info: styleMuted,
  warn: styleWarning,
}

/**
 * Formats the tag before a log, like `(log)`, muted in parentheses like a command's tool, because it says where the
 * line came from the way a tool says where a command came from.
 */
export const logTagElement = (word: string): string => styleMuted(`(${word})`)

/** Formats a log's label and its colon in its kind's color, like `warning:`. */
export const logLabelElement = (logKind: LogKind, word: string): string => LOG_KIND_STYLES[logKind](`${word}:`)

/** Formats a line of a log's text in the terminal's own color, because it's the script's own words. */
export const logTextElement = (line: string): string => stylePlain(line)
