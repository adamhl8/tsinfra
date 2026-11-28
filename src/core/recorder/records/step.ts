import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { MessageRecord } from "#core/recorder/records/message.ts"
import type { StepOptionsRecord } from "#core/recorder/records/step/options.ts"
import type { Comparison, ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import type { StepKind, StepStatus } from "#core/session/step.ts"

/** Returns a new, empty record for the step `name` of `kind`, which the session records on while it runs. */
export const createStepRecord = (name: string, kind: StepKind): StepRecord => ({
  name,
  kind,
  options: {},
  entries: [],
  comparisons: { before: undefined, after: undefined },
  waitingOn: [],
  warnings: [],
})

/** Returns the commands a step ran, in order, without the step messages between them. */
export const getStepCommands = (stepRecord: StepRecord): CommandRecord[] =>
  stepRecord.entries.filter((entry) => entry.kind === "command")

/** The record of a step that finished, with how it turned out. */
export interface FinishedStepRecord extends StepRecord {
  status: StepStatus
}

/** A step's record without an outcome: the running step, which the recorder records on, or the step that failed. */
export interface StepRecord {
  /** The name the script gave the step, or a read step's command. */
  name: string
  kind: StepKind
  /**
   * The options the step set that the report shows, by name, in the order they were recorded: the shell options first,
   * then the step's own. Each is left out when it's at its default, and each secret value is `[MASKED]`.
   */
  options: StepOptionsRecord
  /** The commands the step ran and the messages its functions logged, in the order they happened. */
  entries: StepEntryRecord[]
  comparisons: StepComparisons
  /** The names of the needed steps this step waited on. */
  waitingOn: string[]
  /** What the step found that worked but needs a look, each distinct one once, in the order it was found. */
  warnings: StepWarningRecord[]
}

/** One entry of a step's record: a command it ran, or a message its functions logged. */
type StepEntryRecord = CommandRecord | StepMessageRecord

/** A step message: one a step's function logged, an entry of its step, which places it among the step's commands. */
export interface StepMessageRecord extends MessageRecord {
  kind: "stepMessage"
  /** The part of `converge` that was running. Unset for a step that doesn't converge. */
  phase: ConvergePhase | undefined
}

/** A warning about a step, recorded as its kind, so the report picks the words. */
export interface StepWarningRecord {
  kind: "missingTarget"
  target: string
}

interface StepComparisons {
  before: Comparison | undefined
  after: Comparison | undefined
}
