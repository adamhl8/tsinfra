import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { isPastLineLimit } from "#report/format/details/shared/limits.ts"
import { diffRuleElement } from "#report/format/elements/diff.ts"
import { getMaxWidth } from "#report/utils.ts"

// Show one unchanged line around each change, so a plan stays short.
export const DIFF_CONTEXT_LINES = 1

/** Returns the dim rule for a diff's formatted hunks. */
const formatDiffRule = (hunkLines: string[][]): string => {
  // Draw the rule as wide as the diff's widest line, so it reads as a divider within the diff.
  const ruleWidth = getMaxWidth(hunkLines.flat())
  return diffRuleElement(ruleWidth)
}

/** Returns a diff's formatted hunks as one diff, with a dim rule between hunks but none around the diff. */
export const formatUnframedDiff = (hunkLines: string[][]): string[] => {
  const rule = formatDiffRule(hunkLines)
  return hunkLines.flatMap((lines, index) => (index > 0 ? [rule, ...lines] : lines))
}

/**
 * Returns a diff's formatted hunks as one diff, with a dim rule between hunks and one above and below. A diff longer
 * than `detailLimits` allows, counting the rules between hunks, becomes a note that names the flag that shows it.
 */
export const formatFramedDiff = (hunkLines: string[][], detailLimits: DetailLimits): string[] => {
  const diffLines = formatUnframedDiff(hunkLines)
  if (isPastLineLimit(diffLines.length, detailLimits))
    return [formatLimitNote({ kind: "longDiff", count: diffLines.length })]

  // Frame the diff with a rule above and below, so it stands apart from the lines around it, like a `stderr:` row.
  const rule = formatDiffRule(hunkLines)
  return [rule, ...diffLines, rule]
}
