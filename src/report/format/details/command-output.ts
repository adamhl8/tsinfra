import { messageChain } from "ts-explicit-errors"

import { toPrintedLines } from "#report/format/details/shared/printed-lines.ts"
import type { StreamName } from "#report/format/elements/commands.ts"
import { streamLineElement } from "#report/format/elements/commands.ts"
import { errorLineElement } from "#report/format/elements/entry.ts"
import { exitCodeElement } from "#report/format/elements/values.ts"
import { layoutRowsInOwnColumn } from "#report/format/layout.ts"
import type { AlignedRow } from "#report/format/rows.ts"
import { formatAlignedRow, formatHeadingRow } from "#report/format/rows.ts"
import type { CommandOutputDetail } from "#report/host-block.ts"
import { splitNonEmptyLines } from "#utils.ts"

/**
 * Formats a stream as a row with every line, or none when it printed nothing. Leaves out its trailing whitespace and
 * its terminal escape codes, because the rows are for reading the output, not for its exact value, and keeps its
 * leading whitespace, because that can line up the output.
 */
const formatStreamRows = (streamName: StreamName, stream: string): AlignedRow[] => {
  const streamLines = toPrintedLines(stream)
  if (streamLines.length === 0) return []

  const lineElements = streamLines.map((streamLine) => streamLineElement(streamName, streamLine))
  return [formatAlignedRow(streamName, lineElements)]
}

/**
 * Formats what a command printed as aligned rows: its exit code, even 0, then its stdout and stderr when it printed
 * anything. Shows every line, because the level that shows them is for seeing everything. A command that couldn't run
 * at all shows the error it failed with in place of its exit code, then ssh's stderr when ssh couldn't run it.
 */
const formatCommandOutputRows = (output: CommandOutputDetail): AlignedRow[] => {
  if (output.kind === "failed") {
    const errorLines = splitNonEmptyLines(messageChain(output.error)).map((errorLine) => errorLineElement(errorLine))
    return [formatAlignedRow("error", errorLines), ...formatStreamRows("stderr", output.stderr)]
  }

  const { exitCode, stdout, stderr } = output
  const exitRow = formatAlignedRow("exit", [exitCodeElement(exitCode)])
  return [exitRow, ...formatStreamRows("stdout", stdout), ...formatStreamRows("stderr", stderr)]
}

/**
 * Formats what a command printed under an `output:` heading at `indent`, with its rows one level deeper and their
 * values lined up among themselves. Use a heading, because the rows would otherwise read like more of the command's
 * text.
 */
export const formatCommandOutputLines = (output: CommandOutputDetail, indent: string): string[] =>
  layoutRowsInOwnColumn([formatHeadingRow("output", formatCommandOutputRows(output))]).map((line) => `${indent}${line}`)
