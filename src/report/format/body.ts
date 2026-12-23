import { messageChain } from "ts-explicit-errors"

import { formatDetail } from "#report/format/details.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { errorLineElement } from "#report/format/elements/entry.ts"
import type { FormattedRows } from "#report/format/rows.ts"
import type { StatusLineEntry } from "#report/host-block.ts"
import { splitNonEmptyLines } from "#utils.ts"

/** The lines under an entry's status line, each formatted, before layout lines up its aligned rows and indents them. */
export interface Body {
  /** Unset when the entry has no error, so layout indents the details only under an error. */
  errorLines: string[] | undefined
  detailRows: FormattedRows[]
}

/** Formats an entry's error lines in red, if it failed, and each of its details' rows. */
export const formatBody = (statusLineEntry: StatusLineEntry, detailLimits: DetailLimits): Body => {
  const { details } = statusLineEntry
  const detailRows = details.map((detail) => formatDetail(detail, detailLimits))
  if (statusLineEntry.status !== "failed") return { errorLines: undefined, detailRows }

  // Leave out empty lines, like the one sudo prints after an empty prompt, because they only open a gap in the error.
  const errorText = messageChain(statusLineEntry.error)
  const errorLines = splitNonEmptyLines(errorText).map((errorLine) => errorLineElement(errorLine))
  return { errorLines, detailRows }
}
