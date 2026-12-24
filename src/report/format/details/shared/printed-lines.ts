import { stripANSI } from "bun"

import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import type { AlignedRow } from "#report/format/rows.ts"
import { formatAlignedRow } from "#report/format/rows.ts"
import { splitLines } from "#report/utils.ts"

// Match the `\r` ssh ends each line of its own stderr with.
const TRAILING_CARRIAGE_RETURNS = /\r+$/v

/**
 * Returns what a terminal would show of a line: only what's after its last `\r`, so a progress bar shows its last state
 * and can't write over the row's label.
 */
const toShownLine = (line: string): string => {
  const printedLine = line.replace(TRAILING_CARRIAGE_RETURNS, "")
  return printedLine.slice(printedLine.lastIndexOf("\r") + 1)
}

/**
 * Splits what a command printed into the lines a terminal would show, without its terminal escape codes or its trailing
 * whitespace. Strips the codes before anything else, so a line that holds nothing else is an empty one.
 */
export const toPrintedLines = (text: string): string[] => {
  const strippedText = stripANSI(text).trimEnd()
  return splitLines(strippedText).map((line) => toShownLine(line))
}

/**
 * Formats printed lines as one row, or none when there are no lines. Past the line limit, keeps the last ones, because
 * a command usually ends with its result or the reason it failed, after a note that counts the rest.
 */
export const formatLimitedPrintedRows = (
  label: string,
  printedLines: string[],
  lineElement: (line: string) => string,
  detailLimits: DetailLimits,
): AlignedRow[] => {
  if (printedLines.length === 0) return []

  const { maxLines = printedLines.length } = detailLimits
  const lastLines = printedLines.slice(-maxLines)
  const earlierCount = printedLines.length - lastLines.length
  const noteLines = earlierCount === 0 ? [] : [formatLimitNote({ kind: "earlierLines", count: earlierCount })]
  const lineElements = lastLines.map((lastLine) => lineElement(lastLine))
  return [formatAlignedRow(label, [...noteLines, ...lineElements])]
}
