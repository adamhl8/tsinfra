import { diffArrays } from "diff"

import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { FULL_DIFF_TIMEOUT_MS, isPastLineLimit } from "#report/format/details/shared/limits.ts"
import { gotValueElement, wantValueElement } from "#report/format/elements/values.ts"
import type { AlignedRow, FormattedRows } from "#report/format/rows.ts"
import { formatAlignedRow } from "#report/format/rows.ts"
import { splitLines } from "#report/utils.ts"

/**
 * Returns a side's row: a marker for an empty value, its differing lines, or nothing when every line it has is also in
 * the other side.
 */
const toSideRows = (
  label: string,
  value: string,
  differingLines: string[],
  sideValueElement: (value: string) => string,
): AlignedRow[] => {
  if (value === "") return [formatAlignedRow(label, [sideValueElement(value)])]
  if (differingLines.length === 0) return []
  return [
    formatAlignedRow(
      label,
      differingLines.map((line) => sideValueElement(line)),
    ),
  ]
}

/**
 * Formats two strings as `got` and `want` rows that hold only the lines that differ, so a long list with one change
 * stays short. Lines that go past one of `detailLimits` become a note that names the flag that shows them.
 */
export const formatStringValues = (got: string, want: string, detailLimits: DetailLimits): FormattedRows => {
  const timeout = detailLimits.timeoutMs ?? FULL_DIFF_TIMEOUT_MS
  const changes = diffArrays(splitLines(got), splitLines(want), { timeout })

  const hasTimeLimit = detailLimits.timeoutMs !== undefined
  if (changes === undefined)
    return { kind: "unaligned", rows: [formatLimitNote({ kind: "slowCompare", hasTimeLimit })] }

  const gotLines = changes.filter((change) => change.removed).flatMap((change) => change.value)
  const wantLines = changes.filter((change) => change.added).flatMap((change) => change.value)
  const lineCount = gotLines.length + wantLines.length
  if (isPastLineLimit(lineCount, detailLimits))
    return { kind: "unaligned", rows: [formatLimitNote({ kind: "manyLines", count: lineCount })] }

  const rows = [
    ...toSideRows("got", got, gotLines, gotValueElement),
    ...toSideRows("want", want, wantLines, wantValueElement),
  ]
  return { kind: "aligned", rows }
}
