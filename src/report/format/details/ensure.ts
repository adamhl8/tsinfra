import { isEmpty } from "remeda"

import type { EnsureComparisonValues } from "#core/session/handlers/shared/ensure/comparison.ts"
import { formatListDiff } from "#report/format/details/diff/list.ts"
import { formatBooleanWantRows } from "#report/format/details/ensure/boolean.ts"
import { formatFoundItems, formatFoundRecord } from "#report/format/details/ensure/found.ts"
import { formatRecordValues } from "#report/format/details/ensure/record.ts"
import { formatSetValues } from "#report/format/details/ensure/set.ts"
import { formatStringValues } from "#report/format/details/ensure/string.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import type { FormattedRows } from "#report/format/rows.ts"

/**
 * Formats what an `ensure` compared: `got` and `want` rows, a list's diff, a set's `missing` and `extra` rows, a
 * record's row per key, or a note when the lines, items, or keys can't show. An empty list, set, or record `want` shows
 * what the check found instead, because there's nothing to compare it with.
 */
export const formatEnsureValues = (values: EnsureComparisonValues, detailLimits: DetailLimits): FormattedRows => {
  if (values.kind === "exit" || values.kind === "boolean")
    return { kind: "aligned", rows: formatBooleanWantRows(values) }
  if (values.kind === "string") return formatStringValues(values.got, values.want, detailLimits)
  if (values.kind === "list") {
    if (values.want.length === 0) return formatFoundItems(values.got, detailLimits)
    return { kind: "unaligned", rows: formatListDiff(values.got, values.want, detailLimits) }
  }
  if (values.kind === "set")
    return values.want.length === 0 ? formatFoundItems(values.got, detailLimits) : formatSetValues(values, detailLimits)

  return isEmpty(values.want) ? formatFoundRecord(values.got, detailLimits) : formatRecordValues(values, detailLimits)
}
