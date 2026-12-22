import type {
  Command,
  Detail,
  HostBlock,
  HostBlockEntry,
  Option,
  PieceLevels,
  StepEntry,
  StepEntries,
  VerifyAttempt,
} from "#report/host-block.ts"
import type { Verbosity } from "#report/verbosity.ts"

/** Reports whether a piece shows at `verbosity`: from its `from`, up to its `until` when it has one. */
const isShownAt = ({ from, until }: PieceLevels, verbosity: Verbosity): boolean =>
  verbosity >= from && (until === undefined || verbosity <= until)

/** Returns `piece` only when it shows at `verbosity`. */
const keepShown = <T extends PieceLevels>(piece: T | undefined, verbosity: Verbosity): T | undefined =>
  piece && isShownAt(piece, verbosity) ? piece : undefined

/** Keeps the options that show at `verbosity`, and in each, its entries that show and its value when that shows. */
const keepShownOptions = (options: Option[], verbosity: Verbosity): Option[] =>
  options.flatMap((option) => {
    if (!isShownAt(option, verbosity)) return []

    const value = keepShown(option.value, verbosity)
    const entries = keepShownOptions(option.entries, verbosity)
    return [{ ...option, value, entries }]
  })

/** Returns `command` with its options and what it printed only when each shows at `verbosity`. */
const keepShownCommandPieces = (command: Command, verbosity: Verbosity): Command => {
  const options = keepShownOptions(command.options, verbosity)
  const output = keepShown(command.output, verbosity)
  return { ...command, options, output }
}

/**
 * Keeps a step entry when it shows at `verbosity`: a command always, with only its pieces that show, and a step log
 * when it shows.
 */
const keepShownStepEntry = (stepEntry: StepEntry, verbosity: Verbosity): StepEntry[] => {
  if (stepEntry.kind === "command") return [keepShownCommandPieces(stepEntry, verbosity)]
  return isShownAt(stepEntry, verbosity) ? [stepEntry] : []
}

/** Returns `verifyAttempt` with only the entries that show at `verbosity`. */
const keepShownInVerifyAttempt = (verifyAttempt: VerifyAttempt, verbosity: Verbosity): VerifyAttempt => {
  const entries = verifyAttempt.entries.flatMap((entry) => keepShownStepEntry(entry, verbosity))
  return { ...verifyAttempt, entries }
}

/** Returns `stepEntries` with only the entries that show at `verbosity`, in each phase of a converge step's. */
const keepShownInStepEntries = (stepEntries: StepEntries, verbosity: Verbosity): StepEntries => {
  if (!stepEntries.isConvergeStep) {
    const entries = stepEntries.entries.flatMap((entry) => keepShownStepEntry(entry, verbosity))
    return { ...stepEntries, entries }
  }

  const check = stepEntries.check.flatMap((entry) => keepShownStepEntry(entry, verbosity))
  const fix = stepEntries.fix.flatMap((entry) => keepShownStepEntry(entry, verbosity))
  const verify = stepEntries.verify.map((verifyAttempt) => keepShownInVerifyAttempt(verifyAttempt, verbosity))
  return { ...stepEntries, check, fix, verify }
}

/**
 * Returns `detail` with only the pieces inside it that show at `verbosity`: the options, the step logs, and what a
 * command printed.
 */
const keepShownInDetail = (detail: Detail, verbosity: Verbosity): Detail => {
  if (detail.kind === "stepOptions") {
    const stepOptions = keepShownOptions(detail.stepOptions, verbosity)
    return { ...detail, stepOptions }
  }

  if (detail.kind === "stepLogs") {
    const stepLogs = detail.stepLogs.filter((stepLog) => isShownAt(stepLog, verbosity))
    return { ...detail, stepLogs }
  }

  if (detail.kind === "stepEntries") {
    const stepEntries = keepShownInStepEntries(detail.stepEntries, verbosity)
    return { ...detail, stepEntries }
  }

  if (detail.kind === "commands") {
    const commands = detail.commands.map((command) => keepShownCommandPieces(command, verbosity))
    return { ...detail, commands }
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
 * Returns a host's block with only what shows at `verbosity`: its options, its warnings, its note, and each entry that
 * shows, with only the pieces that show.
 */
export const toShownHostBlock = (hostBlock: HostBlock, verbosity: Verbosity): HostBlock => {
  const { name, options, warnings, note, entries } = hostBlock
  const shownOptions = keepShownOptions(options, verbosity)
  const shownWarnings = warnings.filter((warning) => isShownAt(warning, verbosity))
  const shownNote = keepShown(note, verbosity)
  const shownEntries = keepShownEntries(entries, verbosity)
  return { name, options: shownOptions, warnings: shownWarnings, note: shownNote, entries: shownEntries }
}
