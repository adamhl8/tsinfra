import { noteElement } from "#report/format/elements/asides.ts"
import { countOf } from "#utils.ts"

/**
 * A note in place of a diff, an `ensure`'s values, or the first lines of a run's or a failed command's output, past a
 * limit. Only the formatter makes one, because the limits follow the verbosity.
 */
export type LimitNote = LineLimitNote | TimeLimitNote

/** A note in place of more lines than the line limit allows, which counts what it stands in for. */
interface LineLimitNote {
  kind: LineLimitNoteKind
  count: number
}

type LineLimitNoteKind =
  // A diff, counted in lines.
  | "longDiff"
  // A string `want`'s differing lines.
  | "manyLines"
  // A set `want`'s differing items.
  | "manyItems"
  // A record `want`'s differing values, at every depth.
  | "manyValues"
  // The items a check found against an empty list or set `want`.
  | "manyFoundItems"
  // The keys a check found against an empty record `want`.
  | "manyFoundKeys"
  // The lines of a run's or a failed command's output before the ones that show.
  | "earlierLines"

/**
 * A note in place of a diff, or a string `want`'s lines, that took too long. `hasTimeLimit` is false when only
 * `FULL_DIFF_TIMEOUT_MS` applied, which no flag lifts.
 */
interface TimeLimitNote {
  kind: TimeLimitNoteKind
  hasTimeLimit: boolean
}

type TimeLimitNoteKind = "slowDiff" | "slowCompare"

/** A line limit note's words for its count, and what the flag that lifts the limit lets you see. */
interface LineLimitNoteWords {
  toWords: (count: number) => string
  shown: ShownWord
}

/** A time limit note's words, and what the flag that lifts the limit lets you see. */
interface TimeLimitNoteWords {
  words: string
  shown: ShownWord
}

/** What the flag that lifts a limit lets you see, as the word that ends the note. */
type ShownWord = "it" | "them"

const LINE_LIMIT_FLAG = "--verbose"
const TIME_LIMIT_FLAG = "-vv"

const LINE_LIMIT_NOTE_WORDS: Record<LineLimitNoteKind, LineLimitNoteWords> = {
  longDiff: { toWords: (count) => `long diff (${count} lines)`, shown: "it" },
  manyLines: { toWords: (count) => `${count} lines differ`, shown: "them" },
  manyItems: { toWords: (count) => `${count} items differ`, shown: "them" },
  manyValues: { toWords: (count) => countOf(count, "value differs", "values differ"), shown: "them" },
  manyFoundItems: { toWords: (count) => countOf(count, "item found", "items found"), shown: "them" },
  manyFoundKeys: { toWords: (count) => countOf(count, "key found", "keys found"), shown: "them" },
  earlierLines: { toWords: (count) => countOf(count, "earlier line", "earlier lines"), shown: "them" },
}

const TIME_LIMIT_NOTE_WORDS: Record<TimeLimitNoteKind, TimeLimitNoteWords> = {
  slowDiff: { words: "diff took too long to compute", shown: "it" },
  slowCompare: { words: "values took too long to compare", shown: "them" },
}

/** Returns the words of a limit note, which name the flag that shows what it stands in for when one does. */
const getLimitNoteWords = (limitNote: LimitNote): string => {
  if ("count" in limitNote) {
    const { toWords, shown } = LINE_LIMIT_NOTE_WORDS[limitNote.kind]
    return `${toWords(limitNote.count)}, run with ${LINE_LIMIT_FLAG} to see ${shown}`
  }

  const { words, shown } = TIME_LIMIT_NOTE_WORDS[limitNote.kind]
  return limitNote.hasTimeLimit ? `${words}, run with ${TIME_LIMIT_FLAG} to see ${shown}` : words
}

/** Formats a note in place of what went past a limit. */
export const formatLimitNote = (limitNote: LimitNote): string => noteElement(getLimitNoteWords(limitNote))
