import { formatCommandOutputLines } from "#report/format/details/command-output.ts"
import { formatCommands } from "#report/format/details/commands.ts"
import { formatFileDiff } from "#report/format/details/diff/file.ts"
import { formatDirValues } from "#report/format/details/dir.ts"
import { formatEnsureValues } from "#report/format/details/ensure.ts"
import { formatFailureOutput } from "#report/format/details/failure-output.ts"
import { formatFileValues } from "#report/format/details/file.ts"
import { formatFailureHint } from "#report/format/details/hint.ts"
import { formatLinkValues } from "#report/format/details/link.ts"
import { formatDetailNote } from "#report/format/details/note.ts"
import { formatPrompt } from "#report/format/details/prompt.ts"
import { formatRunOutput } from "#report/format/details/run-output.ts"
import type { DetailLimits } from "#report/format/details/shared/limits.ts"
import { formatStepEntries } from "#report/format/details/step-entries.ts"
import { formatStepLogRows } from "#report/format/details/step-logs.ts"
import { formatStepWarning } from "#report/format/details/step-warning.ts"
import { formatOptions } from "#report/format/options.ts"
import type { FormattedRows } from "#report/format/rows.ts"
import type { Detail } from "#report/host-block.ts"

/** Formats a detail as the rows it prints as, aligned or not. Checks each kind in the order the details show. */
export const formatDetail = (detail: Detail, detailLimits: DetailLimits): FormattedRows => {
  if (detail.kind === "prompt") return { kind: "unaligned", rows: formatPrompt(detail.text, detail.when) }
  if (detail.kind === "stepOptions") return { kind: "unaligned", rows: formatOptions(detail.stepOptions) }
  if (detail.kind === "diff") return { kind: "unaligned", rows: formatFileDiff(detail.got, detail.want, detailLimits) }
  if (detail.kind === "fileComparisonValues") return { kind: "aligned", rows: formatFileValues(detail.values) }
  if (detail.kind === "linkComparisonValues") return { kind: "aligned", rows: formatLinkValues(detail.values) }
  if (detail.kind === "ensureComparisonValues") return formatEnsureValues(detail.values, detailLimits)
  if (detail.kind === "dirComparisonValues") return { kind: "aligned", rows: formatDirValues(detail.values) }
  if (detail.kind === "failureOutput")
    return { kind: "aligned", rows: formatFailureOutput(detail.failureOutput, detailLimits) }
  if (detail.kind === "runOutput") return { kind: "aligned", rows: formatRunOutput(detail.output, detailLimits) }
  if (detail.kind === "note") return { kind: "unaligned", rows: [formatDetailNote(detail.note)] }
  if (detail.kind === "stepWarning") return { kind: "unaligned", rows: [formatStepWarning(detail.stepWarning)] }
  if (detail.kind === "stepLogs") return { kind: "unaligned", rows: formatStepLogRows(detail.stepLogs) }
  if (detail.kind === "stepEntries") return { kind: "unaligned", rows: formatStepEntries(detail.stepEntries) }
  if (detail.kind === "commands") return { kind: "unaligned", rows: formatCommands(detail.commands) }
  if (detail.kind === "commandOutput") return { kind: "unaligned", rows: formatCommandOutputLines(detail.output, "") }

  return { kind: "unaligned", rows: [formatFailureHint(detail.hint)] }
}
