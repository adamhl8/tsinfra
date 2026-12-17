import { sumBy } from "remeda"

import type {
  RecordComparisonValues,
  RecordPrimitive,
  RecordValue,
  RecordWant,
} from "#core/session/handlers/shared/ensure/comparison/record.ts"
import type {
  DifferingMark,
  DifferingRecord,
} from "#core/session/handlers/shared/ensure/comparison/record/difference/differing.ts"
import type { NestedExtraEntry } from "#core/session/handlers/shared/ensure/comparison/record/difference/nested-extra.ts"
import {
  isNestedList,
  isNestedRecord,
  isNestedSet,
} from "#core/session/handlers/shared/ensure/comparison/record/nested-kinds.ts"
import type { DetailRows } from "#report/format/details.ts"
import type { DiffLimits } from "#report/format/details/diff/limits.ts"
import { isPastLineLimit } from "#report/format/details/diff/limits.ts"
import { formatNestedListDiff } from "#report/format/details/diff/list.ts"
import { formatSetRows } from "#report/format/details/ensure/set.ts"
import type { AlignedRow } from "#report/format/details/shared/aligned-row.ts"
import { countRowLines, formatKeyHeadingRow, formatKeyRow } from "#report/format/details/shared/aligned-row.ts"
import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import { changeElement } from "#report/format/elements/values.ts"
import { getOwnValue } from "#utils.ts"

/** Checks whether a side of a key holds a record or lacks the key, so its rows can nest under the key. */
const isRecordOrAbsent = (value: RecordValue | undefined): value is RecordWant | undefined =>
  value === undefined || isNestedRecord(value)

/** Checks whether a side of a key holds a list or lacks the key, so its diff can nest under the key. */
const isListOrAbsent = (value: RecordValue | undefined): value is readonly RecordValue[] | undefined =>
  value === undefined || isNestedList(value)

/** Checks whether a side of a key holds a set or lacks the key, so its rows can nest under the key. */
const isSetOrAbsent = (value: RecordValue | undefined): value is ReadonlySet<RecordPrimitive> | undefined =>
  value === undefined || isNestedSet(value)

type ItemsEntry = Extract<NestedExtraEntry, { kind: "items" }>

/**
 * A record's recorded difference at one level, like `RecordComparisonValues` at the top, with either side absent below
 * it: a key only the host has has no `want`, and a key it doesn't have has no `got`.
 */
interface RecordLevel {
  got: RecordWant | undefined
  want: RecordWant | undefined
  unmet: RecordWant | undefined
  /** The `nestedExtra` entries under this level. */
  nestedExtra: readonly NestedExtraEntry[]
  /** The marks of this level's keys, or nothing when none is marked. */
  differing: DifferingRecord<RecordWant> | undefined
}

/** One key of a level, with its two sides, what's unmet there, the `nestedExtra` entries under it, and its mark. */
interface KeyDifference {
  gotValue: RecordValue | undefined
  wantValue: RecordValue | undefined
  unmetValue: RecordValue | undefined
  nestedExtra: readonly NestedExtraEntry[]
  differingMark: DifferingMark<RecordValue> | undefined
}

/**
 * Rows of a record's difference, and how many values differ in them: a changed key, a nested set's item, or a nested
 * list's added or removed item.
 */
interface CountedRows<Rows> {
  rows: Rows
  differingValueCount: number
}

/**
 * Returns the keys a level shows: the ones `differing` marks, `want`'s first, then the host's. A level `want` doesn't
 * have shows all of the host's keys, because `differing` marks only the key that holds it, and every key in it is
 * extra.
 */
const getShownKeys = (level: RecordLevel): string[] => {
  const { got, want, differing } = level
  if (want === undefined) return Object.keys(got ?? {})
  return Object.keys(differing ?? {})
}

/** Returns a key's sides from its level, with what's unmet there, the entries under it, and its mark. */
const toKeyDifference = (level: RecordLevel, key: string, depth: number): KeyDifference => ({
  gotValue: getOwnValue(level.got, key),
  wantValue: getOwnValue(level.want, key),
  unmetValue: getOwnValue(level.unmet, key),
  nestedExtra: level.nestedExtra.filter(({ path }) => path[depth] === key),
  differingMark: getOwnValue(level.differing, key),
})

/**
 * Formats a row per key the recorded difference holds at a level, from the host's value to the wanted one, with
 * `(none)` for a side without the key. A key that holds a record, a list, or a set on both sides, or on one side with
 * the other side absent, gets a heading with its rows or diff under it. Two kinds of value at one key, like a string
 * and a record, show on one row. `depth` is where an entry's path names this level's keys. Counts each value that
 * differs, but not a heading, because what differs is under it.
 */
const formatRecordRows = (level: RecordLevel, depth: number, diffLimits: DiffLimits): CountedRows<AlignedRow[]> => {
  const keyRows = getShownKeys(level).map((key) => {
    const keyDifference = toKeyDifference(level, key, depth)
    // oxlint-disable-next-line no-use-before-define - a nested record's rows are a record's rows
    const nested = formatNestedRows(keyDifference, depth + 1, diffLimits)
    if (nested) {
      const headingRow = formatKeyHeadingRow(key, nested.rows)
      return { row: headingRow, differingValueCount: nested.differingValueCount }
    }

    const change = changeElement(keyDifference.gotValue, keyDifference.wantValue)
    const valueRow = formatKeyRow(key, [change])
    return { row: valueRow, differingValueCount: 1 }
  })

  const rows = keyRows.map(({ row }) => row)
  const differingValueCount = sumBy(keyRows, (keyRow) => keyRow.differingValueCount)
  return { rows, differingValueCount }
}

/**
 * Formats the rows nested under a key: a nested record's rows, a nested list's diff, or a nested set's `missing:` and
 * `extra:` rows. A side without the key counts as an empty one of the other side's kind, so a key only the host has
 * shows its whole value as extra. Returns nothing for two kinds of value, or for a side with nothing to nest, like an
 * empty record against an absent side, so the key shows on one row. `depth` is the nested level's.
 */
const formatNestedRows = (
  keyDifference: KeyDifference,
  depth: number,
  diffLimits: DiffLimits,
): CountedRows<DetailRows> | undefined => {
  const { gotValue, wantValue, unmetValue, nestedExtra, differingMark } = keyDifference

  if (isRecordOrAbsent(gotValue) && isRecordOrAbsent(wantValue)) {
    const unmet = isRecordOrAbsent(unmetValue) ? unmetValue : undefined
    // Pass `true` down as no marks, because it marks the key itself, like an empty wanted record.
    const differing = differingMark === true ? undefined : differingMark
    const { rows, differingValueCount } = formatRecordRows(
      { got: gotValue, want: wantValue, unmet, nestedExtra, differing },
      depth,
      diffLimits,
    )
    return rows.length > 0 ? { rows: { kind: "aligned", rows }, differingValueCount } : undefined
  }

  if (isListOrAbsent(gotValue) && isListOrAbsent(wantValue)) {
    const { diffLines, differingValueCount } = formatNestedListDiff(gotValue ?? [], wantValue ?? [], diffLimits)
    return diffLines.length > 0 ? { rows: { kind: "unaligned", rows: diffLines }, differingValueCount } : undefined
  }

  if (isSetOrAbsent(gotValue) && isSetOrAbsent(wantValue)) {
    const missing = isNestedSet(unmetValue) ? [...unmetValue] : []
    // Find the set's own entry, whose path ends at the key that holds it.
    const itemsEntry = nestedExtra.find(
      (entry): entry is ItemsEntry => entry.kind === "items" && entry.path.length === depth,
    )
    const extra = wantValue === undefined ? [...(gotValue ?? [])] : (itemsEntry?.value ?? [])
    const setRows = formatSetRows(missing, extra)
    const differingValueCount = missing.length + extra.length
    return setRows.length > 0 ? { rows: { kind: "aligned", rows: setRows }, differingValueCount } : undefined
  }

  return undefined
}

/**
 * Formats a record's rows, one per key that differs, from the host's value to the wanted one, with `(none)` for a side
 * without the key, and the keys of a nested record, the diff of a nested list, and the items of a nested set under a
 * heading. Shows the keys in `want`'s order, then the extra ones in the check's order. More lines than `diffLimits`
 * allows become a note that counts the values that differ, at every depth.
 */
export const formatRecordValues = (values: RecordComparisonValues, diffLimits: DiffLimits): DetailRows => {
  const { rows, differingValueCount } = formatRecordRows(values, 0, diffLimits)

  if (isPastLineLimit(countRowLines(rows), diffLimits))
    return { kind: "unaligned", rows: [formatLimitNote({ kind: "manyValues", count: differingValueCount })] }

  return { kind: "aligned", rows }
}
