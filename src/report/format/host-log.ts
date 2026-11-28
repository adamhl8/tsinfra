import type { LogKind } from "#core/session/handlers/log.ts"
import type { FormattedHostLogEntry } from "#report/format.ts"
import { hostLogLabelElement, logTextElement } from "#report/format/elements/logs.ts"
import type { HostLogEntry } from "#report/host-block.ts"
import { splitLines } from "#report/utils.ts"

/** The word each kind of log is labeled with, a host log or a step log. */
export const LOG_KIND_WORDS: Record<LogKind, string> = {
  info: "info",
  warn: "warning",
}

/**
 * Formats a host log entry as an aligned row of its kind's label and its text, so the text's later lines go under its
 * first.
 */
export const formatHostLogEntry = (hostLogEntry: HostLogEntry): FormattedHostLogEntry => {
  const { logKind, text } = hostLogEntry
  const label = `${hostLogLabelElement(logKind, LOG_KIND_WORDS[logKind])} `
  const valueLines = splitLines(text).map((line) => logTextElement(line))
  return { kind: "hostLog", row: { kind: "value", label, valueLines } }
}
