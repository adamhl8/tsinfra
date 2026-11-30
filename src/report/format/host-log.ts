import type { AlignedRow } from "#report/format/details/shared/aligned-row.ts"
import { formatLogRow } from "#report/format/log.ts"
import type { HostLogEntry } from "#report/host-block.ts"

/** A host log entry formatted as one aligned row: its label, then its text. */
export interface FormattedHostLogEntry {
  kind: "hostLog"
  row: AlignedRow
}

/** Formats a host log entry as one aligned row, like a step log's under its step. */
export const formatHostLogEntry = (hostLogEntry: HostLogEntry): FormattedHostLogEntry => ({
  kind: "hostLog",
  row: formatLogRow(hostLogEntry, 0),
})
