import type { ArrayChange } from "diff"
import { diffArrays } from "diff"
import { isDeepEqual } from "remeda"

import type { RecordValue } from "#core/session/handlers/shared/ensure/comparison/record.ts"
import { DIFF_CONTEXT_LINES, formatFramedDiff, formatUnframedDiff } from "#report/format/details/diff/frame.ts"
import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { FULL_DIFF_TIMEOUT_MS } from "#report/format/details/shared/limits.ts"
import type { ListItemChange } from "#report/format/elements/values.ts"
import { listDiffItemElement } from "#report/format/elements/values.ts"

/** An item of a list diff, and whether it's only on the host, only in `want`, or on both. */
interface ListDiffItem {
  item: RecordValue
  itemChange: ListItemChange
}

/** Returns which side a change from `diffArrays` is on. */
const toListItemChange = (change: ArrayChange<RecordValue>): ListItemChange => {
  if (change.removed) return "removed"
  if (change.added) return "added"
  return "unchanged"
}

/**
 * Groups a list diff's items into hunks, the way `structuredPatch` does for lines: each changed item, with
 * `DIFF_CONTEXT_LINES` unchanged items on each side, and a new hunk where unchanged items are skipped.
 */
const toListDiffHunks = (diffItems: ListDiffItem[]): ListDiffItem[][] => {
  const isNearChange = (index: number) =>
    diffItems
      .slice(Math.max(0, index - DIFF_CONTEXT_LINES), index + DIFF_CONTEXT_LINES + 1)
      .some(({ itemChange }) => itemChange !== "unchanged")

  const hunks: ListDiffItem[][] = []
  let hunk: ListDiffItem[] = []
  for (const [index, diffItem] of diffItems.entries()) {
    if (isNearChange(index)) hunk.push(diffItem)
    else if (hunk.length > 0) {
      hunks.push(hunk)
      hunk = []
    }
  }
  if (hunk.length > 0) hunks.push(hunk)
  return hunks
}

/**
 * Returns an item diff's items from `got` to `want`, or nothing when it took longer than `detailLimits` allows. Matches
 * items with `isDeepEqual`, so a nested record or list matches by value.
 */
const toListDiffItems = (
  got: readonly RecordValue[],
  want: readonly RecordValue[],
  detailLimits: DetailLimits,
): ListDiffItem[] | undefined => {
  const timeout = detailLimits.timeoutMs ?? FULL_DIFF_TIMEOUT_MS
  const changes = diffArrays([...got], [...want], { timeout, comparator: isDeepEqual })
  if (changes === undefined) return undefined

  return changes.flatMap((change) => change.value.map((item) => ({ item, itemChange: toListItemChange(change) })))
}

/** Returns an item diff's hunks, each item after its `-`, `+`, or space. */
const formatListDiffHunks = (diffItems: ListDiffItem[]): string[][] =>
  toListDiffHunks(diffItems).map((hunk) => hunk.map(({ item, itemChange }) => listDiffItemElement(itemChange, item)))

/**
 * Returns an item diff from `got` to `want`, each item after its `-`, `+`, or space, with a dim rule between hunks and
 * around the diff. It diffs items, not lines, so an item with a newline in it stays one item. A diff that goes past one
 * of `detailLimits` becomes a note that names the flag that shows it.
 */
export const formatListDiff = (got: string[], want: string[], detailLimits: DetailLimits): string[] => {
  const diffItems = toListDiffItems(got, want, detailLimits)
  const hasTimeLimit = detailLimits.timeoutMs !== undefined
  if (diffItems === undefined) return [formatLimitNote({ kind: "slowDiff", hasTimeLimit })]
  const hunkLines = formatListDiffHunks(diffItems)
  return formatFramedDiff(hunkLines, detailLimits)
}

/** A nested list's diff lines, and how many of its items differ. */
interface NestedListDiff {
  diffLines: string[]
  differingValueCount: number
}

/**
 * Returns a nested list's item diff from `got` to `want`, like `formatListDiff`'s but with no rule around it, because
 * its heading and indent already set it apart. An object or array item shows as one line. Leaves the line limit to the
 * record that holds the list, so only the time limit becomes a note here. That note counts as one differing value,
 * because the list differs but its items weren't compared.
 */
export const formatNestedListDiff = (
  got: readonly RecordValue[],
  want: readonly RecordValue[],
  detailLimits: DetailLimits,
): NestedListDiff => {
  const diffItems = toListDiffItems(got, want, detailLimits)
  const hasTimeLimit = detailLimits.timeoutMs !== undefined
  if (diffItems === undefined) {
    const slowDiffNote = formatLimitNote({ kind: "slowDiff", hasTimeLimit })
    return { diffLines: [slowDiffNote], differingValueCount: 1 }
  }

  const hunkLines = formatListDiffHunks(diffItems)
  const diffLines = formatUnframedDiff(hunkLines)
  const differingValueCount = diffItems.filter(({ itemChange }) => itemChange !== "unchanged").length
  return { diffLines, differingValueCount }
}
