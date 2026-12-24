import { dropWhile } from "remeda"

import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { formatLimitedPrintedRows, toPrintedLines } from "#report/format/details/shared/printed-lines.ts"
import { runOutputLineElement } from "#report/format/elements/commands.ts"
import type { AlignedRow } from "#report/format/rows.ts"

/**
 * Formats a run's output as a row, or none when it holds only terminal escape codes. Keeps the empty lines inside it,
 * because a run's function can lay out what it returns.
 */
export const formatRunOutput = (output: string, detailLimits: DetailLimits): AlignedRow[] => {
  // Leave out empty lines at the start, which are left where a line held only escape codes.
  const printedLines = dropWhile(toPrintedLines(output), (printedLine) => printedLine.trim() === "")
  return formatLimitedPrintedRows("output", printedLines, runOutputLineElement, detailLimits)
}
