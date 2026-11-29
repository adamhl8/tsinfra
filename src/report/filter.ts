import type {
  Command,
  Detail,
  HostBlock,
  HostBlockEntry,
  PieceLevels,
  StepLog,
  StepOption,
} from "#report/host-block.ts"
import type { Verbosity } from "#report/verbosity.ts"

/** Reports whether a piece shows at `verbosity`: from its `from`, up to its `until` when it has one. */
const isShownAt = ({ from, until }: PieceLevels, verbosity: Verbosity): boolean =>
  verbosity >= from && (until === undefined || verbosity <= until)

/** Returns `piece` only when it shows at `verbosity`. */
const keepShown = <T extends PieceLevels>(piece: T | undefined, verbosity: Verbosity): T | undefined =>
  piece && isShownAt(piece, verbosity) ? piece : undefined

/** Returns `stepOption` with each value in it, its own and its entries', only when the value shows at `verbosity`. */
const keepShownStepOptionValues = (stepOption: StepOption, verbosity: Verbosity): StepOption => {
  const value = keepShown(stepOption.value, verbosity)
  const entries = stepOption.entries.map((entry) => keepShownStepOptionValues(entry, verbosity))
  return { ...stepOption, value, entries }
}

/** Returns `command` with its options' values and what it printed only when each shows at `verbosity`. */
const keepShownCommandPieces = (command: Command, verbosity: Verbosity): Command => {
  const options = command.options.map((option) => keepShownStepOptionValues(option, verbosity))
  const output = keepShown(command.output, verbosity)
  return { ...command, options, output }
}

/** Returns `stepLog` with its `amongCommands` piece only when it shows at `verbosity`. */
const keepShownStepLogPieces = (stepLog: StepLog, verbosity: Verbosity): StepLog => {
  const amongCommands = keepShown(stepLog.amongCommands, verbosity)
  return { ...stepLog, amongCommands }
}

/**
 * Returns `detail` with only the pieces inside it that show at `verbosity`: an option's values, the step logs and where
 * each shows, a commands detail's phase headings, and what a command printed.
 */
const keepShownInDetail = (detail: Detail, verbosity: Verbosity): Detail => {
  if (detail.kind === "stepOptions") {
    const stepOptions = detail.stepOptions.map((stepOption) => keepShownStepOptionValues(stepOption, verbosity))
    return { ...detail, stepOptions }
  }

  if (detail.kind === "stepLogs") {
    const shownStepLogs = detail.stepLogs.filter((stepLog) => isShownAt(stepLog, verbosity))
    const stepLogs = shownStepLogs.map((stepLog) => keepShownStepLogPieces(stepLog, verbosity))
    return { ...detail, stepLogs }
  }

  if (detail.kind === "commands") {
    const commands = detail.commands.map((command) => keepShownCommandPieces(command, verbosity))
    const phaseHeadings = keepShown(detail.phaseHeadings, verbosity)
    return { ...detail, commands, phaseHeadings }
  }

  return detail
}

/** Keeps the entries that show at `verbosity`, each with only the status reason and details that show. */
const keepShownEntries = (hostBlockEntries: HostBlockEntry[], verbosity: Verbosity): HostBlockEntry[] =>
  hostBlockEntries.flatMap((hostBlockEntry): HostBlockEntry[] => {
    // Keep a host log only when its own level shows, because nothing inside it has a level.
    if (hostBlockEntry.kind === "hostLog") return isShownAt(hostBlockEntry, verbosity) ? [hostBlockEntry] : []

    const shownDetails = hostBlockEntry.details.filter((detail) => isShownAt(detail, verbosity))
    const details = shownDetails.map((detail) => keepShownInDetail(detail, verbosity))
    // Keep an entry when anything inside it shows, like a warning on a step that was already right, so it can't be missed.
    const isShown = isShownAt(hostBlockEntry, verbosity) || details.length > 0
    if (hostBlockEntry.status === "failed") return isShown ? [{ ...hostBlockEntry, details }] : []

    const reason = keepShown(hostBlockEntry.reason, verbosity)
    const isStepShown = isShown || reason !== undefined
    return isStepShown ? [{ ...hostBlockEntry, reason, details }] : []
  })

/**
 * Returns a host's block with only what shows at `verbosity`: its warnings, its note, and each entry that shows, with
 * only the pieces that show.
 */
export const toShownHostBlock = (hostBlock: HostBlock, verbosity: Verbosity): HostBlock => {
  const { name, warnings, note, entries } = hostBlock
  const shownWarnings = warnings.filter((warning) => isShownAt(warning, verbosity))
  const shownNote = keepShown(note, verbosity)
  const shownEntries = keepShownEntries(entries, verbosity)
  return { name, warnings: shownWarnings, note: shownNote, entries: shownEntries }
}
