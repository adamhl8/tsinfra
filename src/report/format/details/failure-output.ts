import { formatLimitNote } from "#report/format/details/shared/limit-note.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import type { StreamName } from "#report/format/elements/commands.ts"
import { failureCommandLineElement, streamLineElement } from "#report/format/elements/commands.ts"
import type { AlignedRow } from "#report/format/rows.ts"
import { formatAlignedRow } from "#report/format/rows.ts"
import type { FailureOutput } from "#report/host-block.ts"
import { splitNonEmptyLines } from "#utils.ts"

/**
 * Formats a stream as a row without its empty lines, or none when it has no other lines. Past the line limit, keeps its
 * last lines, because the reason a command failed is usually at the end, after a note that counts the rest.
 */
const formatLimitedStreamRows = (streamName: StreamName, stream: string, detailLimits: DetailLimits): AlignedRow[] => {
  const streamLines = splitNonEmptyLines(stream)
  if (streamLines.length === 0) return []

  const { maxLines = streamLines.length } = detailLimits
  const lastLines = streamLines.slice(-maxLines)
  const earlierCount = streamLines.length - lastLines.length
  const noteLines = earlierCount === 0 ? [] : [formatLimitNote({ kind: "earlierLines", count: earlierCount })]
  const lineElements = lastLines.map((streamLine) => streamLineElement(streamName, streamLine))
  return [formatAlignedRow(streamName, [...noteLines, ...lineElements])]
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
