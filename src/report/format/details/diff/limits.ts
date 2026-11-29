import type { Verbosity } from "#report/verbosity.ts"

/**
 * How far a diff, or a comparison of an `ensure`'s lines, may go before it becomes a note that names the flag that
 * shows it. An unset limit doesn't apply.
 */
export interface DiffLimits {
  /** How long to compute it before giving up. Unset allows `FULL_DIFF_TIMEOUT_MS`. */
  timeoutMs: number | undefined
  /** How many lines it may show, counting a diff's rules between hunks. Unset shows every line. */
  maxLines: number | undefined
}

// Give up quickly below `-vv`, so a value that changed throughout can't stall `plan`.
const QUICK_TIMEOUT_MS = 200
// Hide more than 15 lines below `-v`, so one big change can't push the rest of a plan off the screen.
const MAX_LINES = 15

/** Checks whether `lineCount` lines go past the line limit in `diffLimits`, which doesn't apply when it's unset. */
export const isPastLineLimit = (lineCount: number, diffLimits: DiffLimits): boolean =>
  diffLimits.maxLines !== undefined && lineCount > diffLimits.maxLines

/** Returns the limits at `verbosity`: the time and the lines below `-v`, the time alone at `-v`, and none from `-vv`. */
export const toDiffLimits = (verbosity: Verbosity): DiffLimits => {
  const timeoutMs = verbosity < 2 ? QUICK_TIMEOUT_MS : undefined
  const maxLines = verbosity < 1 ? MAX_LINES : undefined
  return { timeoutMs, maxLines }
}

// Stop computing a full diff after this long anyway, so a value that's hard to diff can't hang the run.
export const FULL_DIFF_TIMEOUT_MS = 10_000
// Show one unchanged line around each change, so a plan stays short.
export const DIFF_CONTEXT_LINES = 1
