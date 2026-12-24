import { isDeepEqual, uniqueWith } from "remeda"

import type { FailureHint } from "#core/recorder/failure-hints.ts"
import type { HostRecord, HostWarningRecord } from "#core/recorder/records/host.ts"
import type { UnownedFailureRecord } from "#core/recorder/records/host/failure.ts"
import type { PromptWhen, StepWarningRecord } from "#core/recorder/records/step.ts"
import type { FileComparisonValues } from "#core/session/handlers/file/comparison.ts"
import type { LinkComparisonValues } from "#core/session/handlers/link/comparison.ts"
import type { LogKind } from "#core/session/handlers/log.ts"
import type { ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import type { EnsureComparisonValues } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { RecordComparisonValues } from "#core/session/handlers/shared/ensure/comparison/record.ts"
import type { ToolName } from "#core/session/handlers/tools.ts"
import type { StepKind, StepStatus } from "#core/session/step.ts"
import type { Milliseconds } from "#core/utils.ts"
import type { Mode } from "#mode.ts"
import { toHostBlockEntries } from "#report/host-block/entries.ts"
import { toHostNote } from "#report/host-block/host-note.ts"
import { toOptions } from "#report/host-block/options.ts"
import type { Verbosity } from "#report/verbosity.ts"

/** The levels a piece of a block shows at: from `from`, up to `until` when it has one. The builder decides both. */
export interface PieceLevels {
  from: Verbosity
  until?: Verbosity
}

/** A host's block: its name, then its options, its warnings, and its note, if it has any, then its entries. */
export interface HostBlock {
  name: string
  /** The options the host set, which show once, because they're for the whole host, not one step. */
  options: Option[]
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
  name: EntryName
  kind: StepKind
  status: StepStatus
  /** Why the step has its status, which shows after the name. Unset when the status needs no reason. */
  reason: StatusReason | undefined
}

/** The entry of the host's failure: a step's, or one no step owns. */
export interface HostFailureEntry extends BaseStatusLineEntry {
  /** Unset for a host function failure, which the block's header already names the host of. */
  name: EntryName | undefined
  kind: EntryKind
  status: "failed"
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
  // What the step prompts a person to do, the script's words, and when the person sees it.
  & (
    | { kind: "prompt"; text: string; when: PromptWhen }
    // The options the script set that change how the step's commands ran, like `sudo`.
    | { kind: "stepOptions"; stepOptions: Option[] }
    | { kind: "diff"; got: string; want: string }
    // Holds everything about a file but a text diff, which is a detail of its own.
    | { kind: "fileComparisonValues"; values: FileComparisonValues }
    | { kind: "linkComparisonValues"; values: LinkComparisonValues }
    | { kind: "ensureComparisonValues"; values: EnsureComparisonValues }
    // A `dir` step's record, which shows like a file's attribute rows, with its mode in both notations.
    | { kind: "dirComparisonValues"; values: RecordComparisonValues }
    // What the failed command printed, or for a failed verification, what the fix or the last check printed.
    | { kind: "failureOutput"; failureOutput: FailureOutput }
    // What a run's command printed, or the string its function returned.
    | { kind: "runOutput"; output: string }
    // tsinfra's own aside about the details around it.
    | { kind: "note"; note: DetailNote }
    // Something that worked, but needs a look, like a link to a path where nothing exists.
    | { kind: "stepWarning"; stepWarning: StepWarningRecord }
    // Every step log the step's functions logged, in the order they were logged, as rows under the step. Its levels end
    // where the step entries detail's begin, because from there the logs show among the commands.
    | { kind: "stepLogs"; stepLogs: StepLog[] }
    // A step's commands and the step logs among them, in its record's shape.
    | { kind: "stepEntries"; stepEntries: StepEntries }
    // Commands no step ran, in the order they ran, like the ones preparation ran.
    | { kind: "commands"; commands: Command[] }
    // What a read or inspect step's one command printed, because the step lists no commands to show it under.
    | { kind: "commandOutput"; output: CommandOutputDetail }
    // How to fix a failure, like setting the host's `sudo` option.
    | { kind: "hint"; hint: FailureHint }
  )

/**
 * One option the script set, like `sudo`, or one entry of an option, like a variable of `env`. Its levels are where its
 * name shows. Its value is a piece of its own, which the filter leaves out below its level.
 */
export interface Option extends PieceLevels {
  name: string
  namedBy: OptionNamedBy
  value: OptionValue | undefined
  entries: Option[]
}

/**
 * Who chose an option's name, or an entry's: tsinfra, like `sudo` or a wait's `timeout`, or the script, like a variable
 * of `env`.
 */
export type OptionNamedBy = "tsinfra" | "script"

/** An option's value, with the levels it shows at. A secret value is masked. */
export interface OptionValue extends PieceLevels {
  value: string | string[] | boolean | Milliseconds
}

/** Tsinfra's own aside about the details around it, as its kind, so the report picks the words. */
export type DetailNote =
  // The values from before the fix, under a failure, which may no longer be true.
  | { kind: "valuesBeforeFix" }
  // Several commands in one phase of a failed step wrote to stderr, which shows only at a higher level.
  | { kind: "commandsWroteStderr"; phase: FailedVerifyPhase }
  // The verify phase waited for the host to match, with how many times it checked and how long the phase took.
  | { kind: "verifyAttempts"; count: number; duration: Milliseconds }
  // The host function threw outside any step.
  | { kind: "hostFunctionFailure" }
  // The host's saved state couldn't be cleared after every step ran, so the next apply shows the steps that changed as
  // `resume`.
  | { kind: "savedStateFailure" }

/** The phases of a step whose commands can explain why its verification failed. */
export type FailedVerifyPhase = Extract<ConvergePhase, "fix" | "verify">

/**
 * A step's commands and the step logs among them, in its record's shape: a converge step's by phase, and a direct
 * step's in the order they happened. `isConvergeStep` tells them apart, like it does the records.
 */
export type StepEntries = ConvergeStepEntries | DirectStepEntries

/** A converge step's entries by phase, each phase's in the order they happened. A phase that ran nothing is empty. */
export interface ConvergeStepEntries {
  isConvergeStep: true
  check: StepEntry[]
  fix: StepEntry[]
  verify: VerifyAttempt[]
}

/** A direct step's entries, in the order they happened. */
interface DirectStepEntries {
  isConvergeStep: false
  entries: StepEntry[]
}

/**
 * One time the verify phase ran the check, which a wait tries again until the host matches. Holds its entries in the
 * order they happened, so a log's place among the commands is its position.
 */
export interface VerifyAttempt {
  /** Which attempt this is. Unset when the step verified once. */
  number: number | undefined
  entries: StepEntry[]
  /** How many attempts after this one matched the attempt before them and were left out. */
  repeatCount: number
}

/** One of a step's entries: a command it ran, or a log its functions logged. */
export type StepEntry = Command | StepLog

/**
 * A command that ran on the host, and its label when tsinfra wrote it, with any secret in its text masked. Its options'
 * values and what it printed are pieces of their own, which the filter leaves out below their level.
 */
export interface Command {
  kind: "command"
  cmd: string
  label: string | undefined
  /** The tool whose call ran the command. Unset for a step's own command and for tsinfra's. */
  toolName: ToolName | undefined
  /** The options the tool call set. Empty when it set none, and for a command no tool call ran. */
  options: Option[]
  output: (CommandOutputDetail & PieceLevels) | undefined
}

/**
 * A step log: one a step's functions logged with `h.log`, as its kind, which picks its label, and its text. Its level
 * is its kind's. The same log shows as a row under the step in the step logs detail, and among the commands in the step
 * entries detail, and each detail's levels decide which one shows.
 */
export interface StepLog extends PieceLevels {
  kind: "stepLog"
  logKind: LogKind
  text: string
}

/** What a command printed that can explain a failure. A stream is empty when it printed nothing or is left out. */
export interface FailureOutput {
  /** The command's text for a failed verification, whose error names no command. */
  command: string | undefined
  stdout: string
  stderr: string
}

/**
 * What a command printed: its exit code and both streams, or the error it failed with when it couldn't run at all, with
 * what ssh printed to stderr when ssh is why.
 */
export type CommandOutputDetail =
  | { kind: "exited"; exitCode: number; stdout: string; stderr: string }
  | { kind: "failed"; error: Error; stderr: string }

/** Returns a step's entries as one list, in the order they happened, across a converge step's phases. */
export const flattenStepEntries = (stepEntries: StepEntries): StepEntry[] => {
  if (!stepEntries.isConvergeStep) return stepEntries.entries

  const { check, fix, verify } = stepEntries
  return [...check, ...fix, ...verify.flatMap(({ entries }) => entries)]
}

/**
 * Returns a host's block, with every piece at every level, each with the level it shows from: the host's options, its
 * warnings, each distinct one once, its note, an entry per finished step, then the host's failure, if it failed.
 */
export const toHostBlock = (hostRecord: HostRecord, mode: Mode): HostBlock => {
  const { name } = hostRecord
  const options = toOptions(hostRecord.options)
  // Show every warning at every level, because the script may rely on what it's about.
  const distinctWarnings = uniqueWith(hostRecord.warnings, isDeepEqual)
  // oxlint-disable-next-line oxc/no-map-spread - the warnings are the record's, so its fix's `Object.assign` would change the record
  const warnings = distinctWarnings.map((warning): HostWarning => ({ ...warning, from: 0 }))
  const note = toHostNote(hostRecord)
  const entries = toHostBlockEntries(hostRecord, mode)
  return { name, options, warnings, note, entries }
}
