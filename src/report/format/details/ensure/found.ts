import type { RecordWant } from "#core/session/handlers/shared/ensure/comparison/record.ts"
import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { isPastLineLimit } from "#report/format/details/shared/limits.ts"
import { foundValueElement } from "#report/format/elements/values.ts"
import type { FormattedRows } from "#report/format/rows.ts"
import { countRowLines, formatAlignedRow, formatKeyRow, formatLabelHeadingRow } from "#report/format/rows.ts"

/**
 * Formats what a check found against an empty list or set `want`, as a `found:` row with an item per line. Shows no `-`
 * or `extra:`, because what an item means depends on the check, like an outdated package, which the fix upgrades and
 * doesn't remove. More items than `detailLimits` allows become a note.
 */
export const formatFoundItems = (items: string[], detailLimits: DetailLimits): FormattedRows => {
  if (isPastLineLimit(items.length, detailLimits))
    return { kind: "unaligned", rows: [formatLimitNote({ kind: "manyFoundItems", count: items.length })] }

  const itemLines = items.map((item) => foundValueElement(item))
  return { kind: "aligned", rows: itemLines.length > 0 ? [formatAlignedRow("found", itemLines)] : [] }
}

/**
 * Formats what a check found against an empty record `want`, as its keys under a `found:` heading, each with its value
 * and no `->`, and a nested value on one line. More lines than `detailLimits` allows become a note that counts the
 * keys.
 */
export const formatFoundRecord = (record: RecordWant, detailLimits: DetailLimits): FormattedRows => {
  const keyRows = Object.entries(record).map(([key, value]) => formatKeyRow(key, [foundValueElement(value)]))
  if (keyRows.length === 0) return { kind: "aligned", rows: [] }

  const rows = [formatLabelHeadingRow("found", keyRows)]
  if (isPastLineLimit(countRowLines(rows), detailLimits))
    return { kind: "unaligned", rows: [formatLimitNote({ kind: "manyFoundKeys", count: keyRows.length })] }

  return { kind: "aligned", rows }
}
