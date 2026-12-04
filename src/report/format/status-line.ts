import { entryNameElement, kindElement, statusElement, statusReasonElement } from "#report/format/elements/entry.ts"
import type { EntryStatus, StatusLineEntry, StatusReason } from "#report/host-block.ts"
import { quoteNames } from "#utils.ts"

/** An entry's status line, with each field formatted, before layout puts them on one line. */
export interface StatusLine {
  /** Unset when the entry has no name. */
  name: string | undefined
  kind: string
  status: string
  /** Unset when the entry has no status reason. */
  reason: string | undefined
}

// Give each status its word. The words have no tense, because a line reads the same in `plan`, where nothing has
// changed yet.
const STATUS_WORDS: Record<EntryStatus, string> = {
  unchanged: "unchanged",
  observed: "observed",
  changed: "change",
  ran: "triggered",
  ranAlways: "always",
  ranFromOpenChanges: "triggered",
  waiting: "waiting",
  failed: "failed",
  resume: "resume",
}

const TRIGGERED_BY_OPEN_CHANGE_REASON = "triggered because it didn't complete in an earlier unfinished apply"

/** Returns the words of a step's status reason, like `needs 'A', 'B'`. */
const getStatusReasonWords = (statusReason: StatusReason): string => {
  if (statusReason.kind === "needs") return `needs ${quoteNames(statusReason.needs)}`
  return TRIGGERED_BY_OPEN_CHANGE_REASON
}

/** Formats the fields an entry's status line shows, with a finished step's status reason. */
export const formatStatusLine = (statusLineEntry: StatusLineEntry): StatusLine => {
  const { kind, status } = statusLineEntry
  const name = statusLineEntry.name && entryNameElement(statusLineEntry.name)
  const statusReason = statusLineEntry.status === "failed" ? undefined : statusLineEntry.reason
  const reason = statusReason && statusReasonElement(getStatusReasonWords(statusReason))

  return {
    name,
    kind: kindElement(kind),
    // Leave the colon unstyled, so it reads as punctuation between the status and the kind.
    status: `${statusElement(status, STATUS_WORDS[status])}:`,
    reason,
  }
}
