import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { formatLimitedPrintedRows, toPrintedLines } from "#report/format/details/shared/printed-lines.ts"
import type { StreamName } from "#report/format/elements/commands.ts"
import { failureCommandLineElement, streamLineElement } from "#report/format/elements/commands.ts"
import type { AlignedRow } from "#report/format/rows.ts"
import { formatAlignedRow } from "#report/format/rows.ts"
import type { FailureOutput } from "#report/host-block.ts"

/** Formats a stream as a row without its empty lines, or none when it has no other lines. */
const formatLimitedStreamRows = (streamName: StreamName, stream: string, detailLimits: DetailLimits): AlignedRow[] => {
  const streamLines = toPrintedLines(stream).filter((printedLine) => printedLine.trim() !== "")
  return formatLimitedPrintedRows(streamName, streamLines, (line) => streamLineElement(streamName, line), detailLimits)
}

/**
 * Formats what a command printed that can explain a failure: a `command:` row when it names one, then a row for each
 * stream, so each label names its own value.
 */
export const formatFailureOutput = (failureOutput: FailureOutput, detailLimits: DetailLimits): AlignedRow[] => {
  const { command, stdout, stderr } = failureOutput
  const commandLines = command?.split("\n").map((commandLine) => failureCommandLineElement(commandLine))
  const commandRows = commandLines === undefined ? [] : [formatAlignedRow("command", commandLines)]
  return [
    ...commandRows,
    ...formatLimitedStreamRows("stdout", stdout, detailLimits),
    ...formatLimitedStreamRows("stderr", stderr, detailLimits),
  ]
}
