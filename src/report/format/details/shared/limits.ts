import type { Verbosity } from "#report/verbosity.ts"

/**
 * How far a detail may go before a note takes the place of what's left out: all of a diff or a comparison, because part
 * of one can mislead, and all but the last lines a command printed. The note names the flag that shows it. An unset
 * limit doesn't apply.
 */
export interface DetailLimits {
  /** How long to compute it before giving up. Unset allows `FULL_DIFF_TIMEOUT_MS`. */
  timeoutMs: number | undefined
  /** How many lines it may show, counting a diff's rules between hunks. Unset shows every line. */
  maxLines: number | undefined
}

// Give up quickly below `-vv`, so a value that changed throughout can't stall `plan`.
const QUICK_TIMEOUT_MS = 200
// Show at most 10 lines below `-v`, so one big change or a long output can't push the rest off the screen.
const MAX_LINES = 10

/** Checks whether `lineCount` lines go past the line limit in `detailLimits`, which doesn't apply when it's unset. */
export const isPastLineLimit = (lineCount: number, detailLimits: DetailLimits): boolean =>
  detailLimits.maxLines !== undefined && lineCount > detailLimits.maxLines

/** Returns the limits at `verbosity`: the time and the lines below `-v`, the time alone at `-v`, and none from `-vv`. */
export const toDetailLimits = (verbosity: Verbosity): DetailLimits => {
  const timeoutMs = verbosity < 2 ? QUICK_TIMEOUT_MS : undefined
  const maxLines = verbosity < 1 ? MAX_LINES : undefined
  return { timeoutMs, maxLines }
}

// Stop computing a full diff after this long anyway, so a value that's hard to diff can't hang the run.
export const FULL_DIFF_TIMEOUT_MS = 10_000
