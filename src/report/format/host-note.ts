import { noteElement } from "#report/format/elements/asides.ts"
import type { HostNote } from "#report/host-block.ts"

const HOST_NOTE_WORDS: Record<HostNote["kind"], string> = {
  noEntries: "empty script",
  unfinishedApply: "an earlier apply didn't finish, so follow-ups that didn't complete still trigger",
}

/** Formats the note a block shows before its entries. */
export const formatHostNote = (hostNote: HostNote): string => noteElement(HOST_NOTE_WORDS[hostNote.kind])
