import type { AlignedRow } from "#report/format/details/shared/aligned-row.ts"
import { hostLogLabelElement, logTextElement } from "#report/format/elements/logs.ts"
import { LOG_KIND_WORDS } from "#report/format/log.ts"
import type { HostLogEntry } from "#report/host-block.ts"
import { splitLines } from "#report/utils.ts"

/** A host log entry formatted as one aligned row: its label, then its text. */
export interface FormattedHostLogEntry {
  kind: "hostLog"
  row: AlignedRow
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
