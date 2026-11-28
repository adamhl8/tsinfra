import type { HostLogRecord } from "#core/recorder/records/host.ts"
import type { HostLogEntry } from "#report/host-block.ts"
import { LOG_KIND_LEVELS } from "#report/host-block/entries/details/step-logs.ts"

/** Returns the entry of a host log. */
export const toHostLogEntry = (hostLogRecord: HostLogRecord): HostLogEntry => {
  const { kind, logKind, text } = hostLogRecord
  return { kind, logKind, text, from: LOG_KIND_LEVELS[logKind] }
}
