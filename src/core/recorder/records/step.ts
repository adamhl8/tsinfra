import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { LogRecord } from "#core/recorder/records/log.ts"
import type { StepOptionsRecord } from "#core/recorder/records/step/options.ts"
import type { Comparison, ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import type {
  ConvergeStepKind,
  ConvergeStepStatus,
  DirectStepKind,
  DirectStepStatus,
  StepKind,
} from "#core/session/step.ts"

/** Returns a new, empty record for the converge step `name` of `kind`, which the session records on while it runs. */
export const createConvergeStepRecord = (name: string, kind: ConvergeStepKind): ConvergeStepRecord => ({
  name,
  kind,
  isConvergeStep: true,
  options: {},
  waitingOn: [],
  before: undefined,
  fix: [],
  after: [],
  warnings: [],
})

/** Returns a new, empty record for the direct step `name` of `kind`, which the session records on while it runs. */
export const createDirectStepRecord = (name: string, kind: DirectStepKind): DirectStepRecord => ({
  name,
  kind,
  isConvergeStep: false,
  options: {},
  entries: [],
  warnings: [],
})

/**
 * Returns a step's parts in the order they happened, each with the phase it stands for: a converge step's check before
 * the fix, its fix, then each check after it. A direct step has one part with no phase.
 */
export const getStepParts = (stepRecord: StepRecord): StepPart[] => {
  if (!stepRecord.isConvergeStep) return [{ phase: undefined, entries: stepRecord.entries }]

  const { before, fix, after } = stepRecord
  const beforeParts: StepPart[] = before ? [{ phase: "before", entries: before.entries }] : []
  const afterParts = after.map(({ entries }): StepPart => ({ phase: "after", entries }))
  return [...beforeParts, { phase: "fix", entries: fix }, ...afterParts]
}

/** Returns a step's entries in the order they happened, across its parts. */
export const getStepEntries = (stepRecord: StepRecord): StepEntryRecord[] =>
  getStepParts(stepRecord).flatMap(({ entries }) => entries)

/** Returns the commands a step ran, in order, without the step logs between them. */
export const getStepCommands = (stepRecord: StepRecord): CommandRecord[] =>
  getStepEntries(stepRecord).filter((entry) => entry.kind === "command")

/** The record of a step that finished, with how it turned out, which is one of the statuses its shape can get. */
export type FinishedStepRecord =
  | (ConvergeStepRecord & { status: ConvergeStepStatus })
  | (DirectStepRecord & { status: DirectStepStatus })

/**
 * A step's record without an outcome: the running step, which the recorder records on, or the step that failed. Its
 * shape follows its kind, and `isConvergeStep` tells the two shapes apart, because `kind` alone narrows one kind at a
 * time.
 */
export type StepRecord = ConvergeStepRecord | DirectStepRecord

/** The record of a step that converges: its check before the fix, its fix, and each check after the fix. */
export interface ConvergeStepRecord extends StepRecordBase {
  kind: ConvergeStepKind
  isConvergeStep: true
  /** The names of the needed steps this step waited on. */
  waitingOn: string[]
  /** Unset for a step that waited on `needs`. */
  before: CheckRecord | undefined
  /** The commands the fix ran and the logs it logged, in the order they happened. Empty when no fix ran. */
  fix: StepEntryRecord[]
  /** Each check after the fix, in order. Empty when there was no fix, and with `verify: false`. */
  after: CheckRecord[]
}

/** The record of a direct step, which holds its entries as they happened. */
export interface DirectStepRecord extends StepRecordBase {
  kind: DirectStepKind
  isConvergeStep: false
  /** The commands the step ran and the logs its functions logged, in the order they happened. */
  entries: StepEntryRecord[]
}

/** One check of the host by a step that converges. */
export interface CheckRecord {
  /** When the check started, in milliseconds since the epoch. */
  startedAt: number
  /** The commands the check ran and the logs it logged, in the order they happened. */
  entries: StepEntryRecord[]
  /** Unset when the check failed before it compared. */
  comparison: Comparison | undefined
}

/** What every step's record holds, whatever its kind. */
interface StepRecordBase {
  /** The name the script gave the step, or a read step's command. */
  name: string
  kind: StepKind
  /**
   * The options the step set that the report shows, by name, in the order they were recorded: the shell options first,
   * then the step's own. Each is left out when it's at its default, and each secret value is `[MASKED]`.
   */
  options: StepOptionsRecord
  /** What the step found that worked but needs a look, each time it found it, in order. */
  warnings: StepWarningRecord[]
}

/** A run of a step's entries that share a phase, like one check or the fix. A direct step's one part has no phase. */
export interface StepPart {
  phase: ConvergePhase | undefined
  entries: StepEntryRecord[]
}

/** One entry of a step's record: a command it ran, or a log its functions logged. */
export type StepEntryRecord = CommandRecord | StepLogRecord

/** A step log: one a step's function logged, an entry of its step, which places it among the step's commands. */
export interface StepLogRecord extends LogRecord {
  kind: "stepLog"
}

/** A warning about a step, recorded as its kind, so the report picks the words. */
export interface StepWarningRecord {
  kind: "missingTarget"
  target: string
}
