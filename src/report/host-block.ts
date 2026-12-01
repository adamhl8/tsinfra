import { isDeepEqual, uniqueWith } from "remeda"

import type { FailureHint } from "#core/recorder/failure-hints.ts"
import type { HostRecord, HostWarningRecord } from "#core/recorder/records/host.ts"
import type { UnownedFailureRecord } from "#core/recorder/records/host/failure.ts"
import type { StepWarningRecord } from "#core/recorder/records/step.ts"
import type { EnsureComparisonValues } from "#core/session/handlers/ensure/comparison.ts"
import type { RecordComparisonValues } from "#core/session/handlers/ensure/comparison/record.ts"
import type { FileComparisonValues } from "#core/session/handlers/file/comparison.ts"
import type { LinkComparisonValues } from "#core/session/handlers/link/comparison.ts"
import type { LogKind } from "#core/session/handlers/log.ts"
import type { ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import type { ToolName } from "#core/session/handlers/tools.ts"
import type { StepKind, StepStatus } from "#core/session/step.ts"
import type { Mode } from "#mode.ts"
import { toHostBlockEntries } from "#report/host-block/entries.ts"
import { toHostNote } from "#report/host-block/host-note.ts"
import type { Verbosity } from "#report/verbosity.ts"

/** The levels a piece of a block shows at: from `from`, up to `until` when it has one. The builder decides both. */
export interface PieceLevels {
  from: Verbosity
  until?: Verbosity
}

/** A host's block: its name, then its warnings, then its note, if it has one, then its entries. */
export interface HostBlock {
  name: string
  warnings: HostWarning[]
  note: HostNote | undefined
  entries: HostBlockEntry[]
}

/** A warning about the whole host, which shows before its note and entries, as its kind, so the report picks the words. */
export type HostWarning = HostWarningRecord & PieceLevels

/** A note about the whole host, which shows once, before its entries, as its kind, so the report picks the words. */
export type HostNote = PieceLevels
  // The host recorded no entries and didn't fail.
  & (
    | { kind: "noEntries" }
    // Some steps are `resume`, so follow-ups that didn't complete in an earlier apply still trigger.
    | { kind: "unfinishedApply" }
  )

/** One entry of a host block: a status line, or a host log. */
export type HostBlockEntry = StatusLineEntry | HostLogEntry

/**
 * An entry shown as a status line, with its details under it: a step, or the one failure no step owns. Its levels are
 * where its own line shows, and it also shows when a status reason or a detail inside it shows.
 */
export type StatusLineEntry = FinishedStepEntry | HostFailureEntry

/** The entry of a step that finished. */
export interface FinishedStepEntry extends BaseStatusLineEntry {
  status: StepStatus
  kind: StepKind
  name: EntryName
  /** Why the step has its status, which shows after the name. Unset when the status needs no reason. */
  reason: StatusReason | undefined
}

/** The entry of the host's failure: a step's, or one no step owns. */
export interface HostFailureEntry extends BaseStatusLineEntry {
  status: "failed"
  kind: EntryKind
  /** Unset for a host function failure, which the block's header already names the host of. */
  name: EntryName | undefined
  /** Why the entry failed. */
  error: Error
}

interface BaseStatusLineEntry extends PieceLevels {
  /** How a value would change, or for a failure, what the step last found on the host. */
  details: Detail[]
}

export type EntryStatus = StepStatus | "failed"

/** What a status line entry is about: a kind of step, or a failure no step owns. */
export type EntryKind = StepKind | UnownedFailureKind

/** Where a failure no step owns happened: in preparation, or in the host function, for `host fn`. */
export type UnownedFailureKind = UnownedFailureRecord["kind"]

/** A host log, logged outside a step, shown as its kind's label and its text. Its levels are where it shows. */
export interface HostLogEntry extends PieceLevels {
  kind: "hostLog"
  logKind: LogKind
  text: string
}

/** A host block entry's name, and what kind of name it is, which decides how it's styled. */
export interface EntryName {
  text: string
  kind: EntryNameKind
}

export type EntryNameKind =
  // A name the script gave the step.
  | "step"
  // A name that's a value: a read's or an inspect's command, a file's or a link's path, or a target.
  | "value"

/** Why a step has its status, like `needs 'A', 'B'` for a waiting step, which shows after the step's name. */
export type StatusReason = PieceLevels
  // The names of the steps a waiting step needs.
  & (
    | { kind: "needs"; needs: string[] }
    // A `ranFromOpenChanges` follow-up, which only changes still open from an earlier apply triggered.
    | { kind: "triggeredByOpenChange" }
  )

/** One thing an entry shows under its status line, in the order they show, with the levels it shows at. */
export type Detail = PieceLevels
  // The options the script set that change how the step's commands ran, like `sudo`.
  & (
    | { kind: "stepOptions"; stepOptions: StepOption[] }
    | { kind: "diff"; got: string; want: string }
    // Holds everything about a file but a text diff, which is a detail of its own.
    | { kind: "fileComparisonValues"; values: FileComparisonValues }
    | { kind: "linkComparisonValues"; values: LinkComparisonValues }
    | { kind: "ensureComparisonValues"; values: EnsureComparisonValues }
    // A `dir` step's record, which shows like a file's attribute rows, with its mode in both notations.
    | { kind: "dirComparisonValues"; values: RecordComparisonValues }
    // The stderr of a command that can explain a failure that still differs after its fix.
    | { kind: "stderr"; command: string; stderr: string }
    // tsinfra's own aside about the details around it.
    | { kind: "note"; note: DetailNote }
    // Something that worked, but needs a look, like a link to a path where nothing exists.
    | { kind: "stepWarning"; stepWarning: StepWarningRecord }
    // Every step log the step's functions logged, in the order they were logged.
    | { kind: "stepLogs"; stepLogs: StepLog[] }
    // The commands the step ran, in the order they ran. Its phase headings are a piece of their own, which the filter
    // leaves out below its level, so the commands then show as one list.
    | { kind: "commands"; commands: Command[]; phaseHeadings: PieceLevels | undefined }
    // What a read or inspect step's one command printed, because the step lists no commands to show it under.
    | { kind: "commandOutput"; output: CommandOutputDetail }
    // How to fix a failure, like setting the host's `sudo` option.
    | { kind: "hint"; hint: FailureHint }
  )

/**
 * One option the script set on a step, like `sudo`, or one entry of an option, like a variable of `env`. Its name
 * always shows with the step options detail. Its value is a piece of its own, which the filter leaves out below its
 * level.
 */
export interface StepOption {
  name: string
  value: StepOptionValue | undefined
  entries: StepOption[]
}

/** An option's value, with the levels it shows at. A secret value is masked. */
export interface StepOptionValue extends PieceLevels {
  value: string | boolean
}

/** Tsinfra's own aside about the details around it, as its kind, so the report picks the words. */
export type DetailNote =
  // The values from before the fix, under a failure, which may no longer be true.
  | { kind: "valuesBeforeFix" }
  // Several commands in one phase of a failed step wrote to stderr, which shows only at a higher level.
  | { kind: "commandsWroteStderr"; phase: StillDiffersPhase }
  // The host function threw outside any step.
  | { kind: "hostFunctionFailure" }
  // The host's saved state couldn't be cleared after every step ran, so the next apply shows the steps that changed as
  // `resume`.
  | { kind: "savedStateFailure" }

/** The phases of a step whose commands can explain why its state still differs after the fix. */
export type StillDiffersPhase = Extract<ConvergePhase, "fix" | "after">

/**
 * A step log: one a step's functions logged with `h.log`, as its kind, which picks its label, and its text. Its levels
 * are where it shows. It shows as a row under the step, unless its `amongCommands` piece shows.
 */
export interface StepLog extends PieceLevels {
  logKind: LogKind
  text: string
  /** The part of a step that compares the host's state that logged it. Unset for a step that doesn't compare. */
  phase: ConvergePhase | undefined
  /** How many of the step's commands were recorded when it was logged, which places it among them. */
  commandCount: number
  /** The levels it shows among the step's commands at, in place of a row under the step. */
  amongCommands: PieceLevels | undefined
}

/**
 * A command a step or preparation ran, and its label when tsinfra wrote it, with any secret in its text masked. Its
 * options' values and what it printed are pieces of their own, which the filter leaves out below their level.
 */
export interface Command {
  cmd: string
  label: string | undefined
  /** The tool whose call ran the command. Unset for a step's own command and for tsinfra's. */
  toolName: ToolName | undefined
  /** The options the tool call set. Empty when it set none, and for a command no tool call ran. */
  options: StepOption[]
  /** The part of a step that compares the host's state that ran the command. Unset for a step that doesn't compare. */
  phase: ConvergePhase | undefined
  output: (CommandOutputDetail & PieceLevels) | undefined
}

/** What a command printed: its exit code and both streams, or the error it failed with when it couldn't run at all. */
export type CommandOutputDetail =
  | { kind: "exited"; exitCode: number; stdout: string; stderr: string }
  | { kind: "failed"; error: Error }

/**
 * Returns a host's block, with every piece at every level, each with the level it shows from: the host's warnings, each
 * distinct one once, its note, an entry per finished step, then the host's failure, if it failed.
 */
export const toHostBlock = (hostRecord: HostRecord, mode: Mode): HostBlock => {
  const { name } = hostRecord
  // Show every warning at every level, because the script may rely on what it's about.
  const distinctWarnings = uniqueWith(hostRecord.warnings, isDeepEqual)
  // oxlint-disable-next-line oxc/no-map-spread - the warnings are the record's, so its fix's `Object.assign` would change the record
  const warnings = distinctWarnings.map((warning): HostWarning => ({ ...warning, from: 0 }))
  const note = toHostNote(hostRecord)
  const entries = toHostBlockEntries(hostRecord, mode)
  return { name, warnings, note, entries }
}
