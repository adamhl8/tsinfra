import type { LogKind } from "#core/session/handlers/log.ts"
import type { Style } from "#styles.ts"
import { styleMuted, stylePlain, styleWarning } from "#styles.ts"

// Color a warning like a step's warning, so it stands out, and dim an info, so it reads as background.
const LOG_KIND_STYLES: Record<LogKind, Style> = {
  info: styleMuted,
  warn: styleWarning,
}

/**
 * Formats a host log's label as `- ` and `word` in its kind's color, then an unstyled colon, like `- warning:`. Uses
 * one symbol for both kinds, because a symbol stands for one kind of line, and the word names the log's kind.
 */
export const hostLogLabelElement = (logKind: LogKind, word: string): string =>
  `${LOG_KIND_STYLES[logKind](`- ${word}`)}:`

/** Formats a step log's label and its colon in its kind's color, like a step warning's `warning:`. */
export const stepLogLabelElement = (logKind: LogKind, word: string): string => LOG_KIND_STYLES[logKind](`${word}:`)

/** Formats a line of a log's text in the terminal's own color, because it's the script's own words. */
export const logTextElement = (line: string): string => stylePlain(line)
