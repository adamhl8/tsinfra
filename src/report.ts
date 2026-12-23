import type { StepRecord } from "#core/recorder/records/step.ts"
import { formatHostBlock } from "#report/format.ts"
import { toDetailLimits } from "#report/format/details/shared/limits.ts"
import { entryNameElement, kindElement } from "#report/format/elements/entry.ts"
import type { HostBlock } from "#report/host-block.ts"
import { toStepName } from "#report/host-block/entries/step.ts"
import type { Verbosity } from "#report/verbosity.ts"

interface ReportOptions {
  /** How much of each host's block to show. */
  verbosity: Verbosity
}

/**
 * Renders a block from `toShownHostBlock` at the level `reportOptions` asks for. Filter first, so nothing hidden is
 * formatted or measured for a column.
 */
export const renderHostBlock = (hostBlock: HostBlock, reportOptions: ReportOptions): string | undefined => {
  const { warnings, note, entries } = hostBlock
  // Give a host with nothing to show no block, because its line in the summary already says how it went.
  if (entries.length === 0 && warnings.length === 0 && !note) return

  // Give the detail limits instead of a level, because computing a full diff only to drop it would be slow.
  const detailLimits = toDetailLimits(reportOptions.verbosity)
  return formatHostBlock(hostBlock, detailLimits)
}

/** Renders a step's kind and name the way its status line shows them, on one line, with only the name's first line. */
export const renderStepKindAndName = (stepRecord: StepRecord): string => {
  const stepName = toStepName(stepRecord)
  const firstLine = stepName.text.split("\n", 1)[0] ?? ""
  const kind = kindElement(stepRecord.kind)
  const name = entryNameElement({ ...stepName, text: firstLine })
  return `${kind} ${name}`
}
