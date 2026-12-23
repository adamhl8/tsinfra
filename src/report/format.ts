import type { Body } from "#report/format/body.ts"
import { formatBody } from "#report/format/body.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { hostNameElement } from "#report/format/elements/host.ts"
import type { FormattedHostLogEntry } from "#report/format/host-log.ts"
import { formatHostLogEntry } from "#report/format/host-log.ts"
import { formatHostNote } from "#report/format/host-note.ts"
import type { FormattedHostWarning } from "#report/format/host-warning.ts"
import { formatHostWarning } from "#report/format/host-warning.ts"
import { layoutHostBlock } from "#report/format/layout.ts"
import { formatOptions } from "#report/format/options.ts"
import type { StatusLine } from "#report/format/status-line.ts"
import { formatStatusLine } from "#report/format/status-line.ts"
import type { HostBlock, HostBlockEntry } from "#report/host-block.ts"

/** A host block with each piece formatted, before layout puts them on lines. */
export interface FormattedHostBlock {
  name: string
  /** The options' rows. Empty when the host has none to show. */
  optionsRows: string[]
  warnings: FormattedHostWarning[]
  note: string | undefined
  entries: FormattedHostBlockEntry[]
}

/** An entry with each piece formatted, before layout lines it up with the block's other entries. */
export type FormattedHostBlockEntry = FormattedStatusLineEntry | FormattedHostLogEntry

/** A status line entry with its status line and its body formatted. */
interface FormattedStatusLineEntry {
  kind: "statusLine"
  statusLine: StatusLine
  body: Body
}

/** Formats an entry's pieces, before layout: a status line entry's status line and body, or a host log's row. */
const formatHostBlockEntry = (hostBlockEntry: HostBlockEntry, detailLimits: DetailLimits): FormattedHostBlockEntry => {
  if (hostBlockEntry.kind === "hostLog") return formatHostLogEntry(hostBlockEntry)

  const statusLine = formatStatusLine(hostBlockEntry)
  const body = formatBody(hostBlockEntry, detailLimits)
  return { kind: "statusLine", statusLine, body }
}

/**
 * Formats a built host block as text: its name, then its options, its warnings, its note, and its entries laid out. A
 * diff, or an `ensure`'s lines, stays within `detailLimits`.
 */
export const formatHostBlock = (hostBlock: HostBlock, detailLimits: DetailLimits): string => {
  const name = hostNameElement(hostBlock.name)
  const optionsRows = formatOptions(hostBlock.options)
  const warnings = hostBlock.warnings.map((hostWarning) => formatHostWarning(hostWarning))
  const note = hostBlock.note && formatHostNote(hostBlock.note)
  const entries = hostBlock.entries.map((hostBlockEntry) => formatHostBlockEntry(hostBlockEntry, detailLimits))
  return layoutHostBlock({ name, optionsRows, warnings, note, entries })
}
