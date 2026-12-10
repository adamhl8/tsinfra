import { formatCommandOutputLines } from "#report/format/details/command-output.ts"
import { formatCommands } from "#report/format/details/commands.ts"
import { formatFileDiff } from "#report/format/details/diff/file.ts"
import type { DiffLimits } from "#report/format/details/diff/limits.ts"
import { formatDirValues } from "#report/format/details/dir.ts"
import { formatEnsureValues } from "#report/format/details/ensure.ts"
import { formatFileValues } from "#report/format/details/file.ts"
import { formatFailureHint } from "#report/format/details/hint.ts"
import { formatLinkValues } from "#report/format/details/link.ts"
import { formatDetailNote } from "#report/format/details/note.ts"
import { formatPrompt } from "#report/format/details/prompt.ts"
import type { AlignedRow } from "#report/format/details/shared/aligned-row.ts"
import { formatStderr } from "#report/format/details/stderr.ts"
import { formatStepEntries } from "#report/format/details/step-entries.ts"
import { formatStepLogRows } from "#report/format/details/step-logs.ts"
import { formatStepOptions } from "#report/format/details/step-options.ts"
import { formatStepWarning } from "#report/format/details/step-warning.ts"
import type { Detail } from "#report/host-block.ts"

/**
 * A detail's rows, formatted, before layout positions them. A row is one or more lines. Aligned rows line up their
 * values in one column with the entry's other aligned rows. Unaligned rows, like a diff's lines, print as they are.
 */
export type DetailRows = { kind: "aligned"; rows: AlignedRow[] } | { kind: "unaligned"; rows: string[] }

/** Formats a detail as the rows it prints as, aligned or not. Checks each kind in the order the details show. */
export const formatDetail = (detail: Detail, diffLimits: DiffLimits): DetailRows => {
  if (detail.kind === "prompt") return { kind: "unaligned", rows: formatPrompt(detail.text, detail.when) }
  if (detail.kind === "stepOptions") return { kind: "unaligned", rows: formatStepOptions(detail.stepOptions) }
  if (detail.kind === "diff") return { kind: "unaligned", rows: formatFileDiff(detail.got, detail.want, diffLimits) }
  if (detail.kind === "fileComparisonValues") return { kind: "aligned", rows: formatFileValues(detail.values) }
  if (detail.kind === "linkComparisonValues") return { kind: "aligned", rows: formatLinkValues(detail.values) }
  if (detail.kind === "ensureComparisonValues") return formatEnsureValues(detail.values, diffLimits)
  if (detail.kind === "dirComparisonValues") return { kind: "aligned", rows: formatDirValues(detail.values) }
  if (detail.kind === "stderr") return { kind: "aligned", rows: formatStderr(detail.command, detail.stderr) }
  if (detail.kind === "note") return { kind: "unaligned", rows: [formatDetailNote(detail.note)] }
  if (detail.kind === "stepWarning") return { kind: "unaligned", rows: [formatStepWarning(detail.stepWarning)] }
  if (detail.kind === "stepLogs") return { kind: "unaligned", rows: formatStepLogRows(detail.stepLogs) }
  if (detail.kind === "stepEntries") return { kind: "unaligned", rows: formatStepEntries(detail.stepEntries) }
  if (detail.kind === "commands") return { kind: "unaligned", rows: formatCommands(detail.commands) }
  if (detail.kind === "commandOutput") return { kind: "unaligned", rows: formatCommandOutputLines(detail.output, "") }

  return { kind: "unaligned", rows: [formatFailureHint(detail.hint)] }
}
