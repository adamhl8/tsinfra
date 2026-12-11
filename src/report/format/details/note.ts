import prettyMilliseconds from "pretty-ms"

import { noteElement } from "#report/format/elements/asides.ts"
import type { DetailNote, FailedVerifyPhase } from "#report/host-block.ts"
import { countOf } from "#utils.ts"

// Say when the commands ran, in the note's own words, because a note is a sentence.
const PHASE_DESCRIPTIONS: Record<FailedVerifyPhase, string> = {
  fix: "during the fix",
  verify: "in the last verify attempt",
}

/** Returns the words of an aside under an entry, for its kind. */
const getDetailNoteWords = (note: DetailNote): string => {
  if (note.kind === "valuesBeforeFix") return "values before the fix"
  if (note.kind === "verifyAttempts") {
    const attemptCount = countOf(note.count, "verify attempt", "verify attempts")
    return `${attemptCount} over ${prettyMilliseconds(note.duration)}`
  }
  if (note.kind === "hostFunctionFailure") return "thrown in the host function, outside any step"
  if (note.kind === "savedStateFailure")
    return "every step ran, but tsinfra couldn't clear its saved state on the host, so the next apply shows the steps that changed as 'resume', and they still read as changed to the script"
  return `some commands ${PHASE_DESCRIPTIONS[note.phase]} wrote to stderr, run with -vvv to see what they printed`
}

/** Formats an aside under an entry, in the words for its kind. */
export const formatDetailNote = (note: DetailNote): string => noteElement(getDetailNoteWords(note))
