import type { StructuredPatchHunk } from "diff"
import { structuredPatch } from "diff"

import { DIFF_CONTEXT_LINES, formatFramedDiff } from "#report/format/details/diff/frame.ts"
import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { FULL_DIFF_TIMEOUT_MS } from "#report/format/details/shared/limits.ts"
import { diffGutterElement, diffLineElement } from "#report/format/elements/diff.ts"
import { endWithNewline } from "#report/utils.ts"

/**
 * Returns a hunk's lines, each after a gutter with its line number in `want`. A removed line gets a blank gutter,
 * because it isn't in `want`.
 */
const formatHunk = (hunk: StructuredPatchHunk, gutterWidth: number): string[] => {
  let lineNumber = hunk.newStart
  return hunk.lines.map((diffLine) => {
    if (diffLine.startsWith("-")) return `${" ".repeat(gutterWidth)} ${diffLineElement(diffLine)}`

    const gutter = diffGutterElement(lineNumber, gutterWidth)
    lineNumber += 1
    return `${gutter} ${diffLineElement(diffLine)}`
  })
}

/**
 * Returns a line diff from `got` to `want`, numbered by `want`'s lines, with a dim rule between hunks. A diff that goes
 * past one of `detailLimits` becomes a note that names the flag that shows it.
 */
export const formatFileDiff = (got: string, want: string, detailLimits: DetailLimits): string[] => {
  const timeout = detailLimits.timeoutMs ?? FULL_DIFF_TIMEOUT_MS
  // End both sides with a newline, so jsdiff never adds its "No newline at end of file" line.
  const patch = structuredPatch("", "", endWithNewline(got), endWithNewline(want), undefined, undefined, {
    context: DIFF_CONTEXT_LINES,
    timeout,
  })

  const hasTimeLimit = detailLimits.timeoutMs !== undefined
  if (patch === undefined) return [formatLimitNote({ kind: "slowDiff", hasTimeLimit })]

  // Pad every gutter to the widest line number, so the diff lines start in one column.
  const lastLineNumbers = patch.hunks.map(({ newStart, newLines }) => newStart + newLines - 1)
  const gutterWidth = String(Math.max(1, ...lastLineNumbers)).length
  const hunkLines = patch.hunks.map((hunk) => formatHunk(hunk, gutterWidth))

  return formatFramedDiff(hunkLines, detailLimits)
}
