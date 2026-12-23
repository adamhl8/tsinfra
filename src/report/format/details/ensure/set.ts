import type { EnsureComparisonValues } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { RecordPrimitive } from "#core/session/handlers/shared/ensure/comparison/record.ts"
import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { isPastLineLimit } from "#report/format/details/shared/limits.ts"
import { gotValueElement, wantValueElement } from "#report/format/elements/values.ts"
import type { AlignedRow, FormattedRows } from "#report/format/rows.ts"
import { formatAlignedRow } from "#report/format/rows.ts"

type SetValues = Extract<EnsureComparisonValues, { kind: "set" }>

/**
 * Formats a set's `missing:` and `extra:` rows, `missing` first, because what the script wants is what a reader checks
 * first. Shows a row only for a side that has items.
 */
export const formatSetRows = (missing: readonly RecordPrimitive[], extra: readonly RecordPrimitive[]): AlignedRow[] => {
  const sides = [
    { label: "missing", valueLines: missing.map((item) => wantValueElement(item)) },
    { label: "extra", valueLines: extra.map((item) => gotValueElement(item)) },
  ]
  return sides
    .filter(({ valueLines }) => valueLines.length > 0)
    .map(({ label, valueLines }) => formatAlignedRow(label, valueLines))
}

/**
 * Formats a set's `missing:` and `extra:` rows, like `formatSetRows`. More items than `detailLimits` allows become a
 * note.
 */
export const formatSetValues = ({ missing, extra }: SetValues, detailLimits: DetailLimits): FormattedRows => {
  const itemCount = missing.length + extra.length
  if (isPastLineLimit(itemCount, detailLimits))
    return { kind: "unaligned", rows: [formatLimitNote({ kind: "manyItems", count: itemCount })] }

  return { kind: "aligned", rows: formatSetRows(missing, extra) }
}
