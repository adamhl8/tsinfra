import type { HostEntryRecord, HostRecord } from "#core/recorder/records/host.ts"
import type { Mode } from "#mode.ts"
import type { HostBlockEntry } from "#report/host-block.ts"
import { toHostFailureEntry } from "#report/host-block/entries/host-failure.ts"
import { toHostLogEntry } from "#report/host-block/entries/host-log.ts"
import { toFinishedStepEntry } from "#report/host-block/entries/step.ts"

const toHostBlockEntry = (hostEntryRecord: HostEntryRecord, mode: Mode): HostBlockEntry =>
  hostEntryRecord.kind === "hostLog" ? toHostLogEntry(hostEntryRecord) : toFinishedStepEntry(hostEntryRecord, mode)

/**
 * Returns a host block's entries, at every level: one per entry of the host's record, then the host's failure, if it
 * failed.
 */
export const toHostBlockEntries = (hostRecord: HostRecord, mode: Mode): HostBlockEntry[] => {
  const { entries, failure } = hostRecord
  const recordedEntries = entries.map((hostEntryRecord) => toHostBlockEntry(hostEntryRecord, mode))

  // Show the failure after the other entries, even a step's, because nothing runs once the host has failed.
  // That makes the step that failed the last one.
  const failureEntries = failure ? [toHostFailureEntry(failure, hostRecord)] : []
  return [...recordedEntries, ...failureEntries]
}
