import type { LogRecord } from "#core/recorder/records/log.ts"
import type { LogKind } from "#core/session/handlers/log.ts"
import type { AlignedRow } from "#report/format/details/shared/aligned-row.ts"
import { logLabelElement, logTagElement, logTextElement } from "#report/format/elements/logs.ts"
import { padToWidth, splitLines } from "#report/utils.ts"

// Tag every log, a host log or a step log, so the script's words can't pass for tsinfra's own warnings.
const LOG_TAG_WORD = "log"

/** The word each kind of log is labeled with, a host log or a step log. */
const LOG_KIND_WORDS: Record<LogKind, string> = {
  info: "info",
  warn: "warning",
}

/**
 * Formats a log as an aligned row of its tag, its kind's label, and its text, so the text's later lines go under its
 * first. Pads the tag to `tagWidth` among a step's commands, so it fills the tool column, and leaves it as it is at 0.
 */
export const formatLogRow = (log: LogRecord, tagWidth: number): AlignedRow => {
  const { logKind, text } = log
  const tag = logTagElement(LOG_TAG_WORD)
  const paddedTag = tagWidth === 0 ? tag : padToWidth(tag, tagWidth)
  const label = `${paddedTag} ${logLabelElement(logKind, LOG_KIND_WORDS[logKind])} `
  const valueLines = splitLines(text).map((line) => logTextElement(line))
  return { kind: "value", label, valueLines }
}
