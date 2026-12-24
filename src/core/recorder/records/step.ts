import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { LogRecord } from "#core/recorder/records/log.ts"
import type { StepOptionsRecord } from "#core/recorder/records/step/options.ts"
import type { Comparison } from "#core/session/handlers/shared/converge.ts"
import type {
  ConvergeStepKind,
  ConvergeStepStatus,
  DirectStepKind,
  DirectStepStatus,
  StepKind,
} from "#core/session/step.ts"
import type { Milliseconds } from "#core/utils.ts"

/** Returns a new, empty record for the converge step `name` of `kind`, which the session records on while it runs. */
export const createConvergeStepRecord = (name: string, kind: ConvergeStepKind): ConvergeStepRecord => ({
  name,
  kind,
  isConvergeStep: true,
  options: {},
  prompt: undefined,
  waitingOn: [],
  check: undefined,
  fix: undefined,
  verify: [],
  verifyDuration: undefined,
  warnings: [],
})

/** Returns a new, empty record for the direct step `name` of `kind`, which the session records on while it runs. */
export const createDirectStepRecord = (name: string, kind: DirectStepKind): DirectStepRecord => ({
  name,
  kind,
  isConvergeStep: false,
  options: {},
  prompt: undefined,
  entries: [],
  output: undefined,
  warnings: [],
})

/** Returns a step's entries in the order they happened, across a converge step's phases. */
export const getStepEntries = (stepRecord: StepRecord): StepEntryRecord[] => {
  if (!stepRecord.isConvergeStep) return stepRecord.entries

  const { check, fix, verify } = stepRecord
  return [...(check?.entries ?? []), ...(fix ?? []), ...verify.flatMap(({ entries }) => entries)]
}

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

/** The record of a step that converges: its check, its fix, and each check in its verify phase. */
export interface ConvergeStepRecord extends StepRecordBase {
  kind: ConvergeStepKind
  isConvergeStep: true
  /** The names of the needed steps this step waited on. */
  waitingOn: string[]
  /** Unset for a step that waited on `needs`. */
  check: CheckRecord | undefined
  /**
   * The commands the fix ran and the logs it logged, in the order they happened. Unset until the fix starts, so a step
   * with no fix, or one that failed before its fix, has none.
   */
  fix: StepEntryRecord[] | undefined
  /**
   * Each check after the fix, or after the prompt shows for a step with no fix, in order. Empty when the step didn't
   * get that far, and with `verify: false`.
   */
  verify: CheckRecord[]
  /** How long the verify phase took, from its first check to the end of its wait. Recorded only when it waited. */
  verifyDuration: Milliseconds | undefined
}

/** The record of a direct step, which holds its entries as they happened. */
export interface DirectStepRecord extends StepRecordBase {
  kind: DirectStepKind
  isConvergeStep: false
  /** The commands the step ran and the logs its functions logged, in the order they happened. */
  entries: StepEntryRecord[]
  /**
   * A run's output, trimmed: its command's stdout, or the string its function returned. Unset when that's blank, when
   * the run ran no command, and for every other kind of step.
   */
  output: string | undefined
}

/** One check of the host by a step that converges. */
export interface CheckRecord {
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
  /** What the step prompts a person to do. Unset until the step decides to prompt. */
  prompt: PromptRecord | undefined
  /** What the step found that worked but needs a look, each time it found it, in order. */
  warnings: StepWarningRecord[]
}

/** One entry of a step's record: a command it ran, or a log its functions logged. */
export type StepEntryRecord = CommandRecord | StepLogRecord

/** A step log: one a step's function logged, an entry of its step, which places it among the step's commands. */
export interface StepLogRecord extends LogRecord {
  kind: "stepLog"
}

/** What a step prompts a person to do and when they see it, recorded where it decides, so a failure keeps it. */
export interface PromptRecord {
  /** The prompt the script gave. */
  text: string
  when: PromptWhen
}

/**
 * When a step's prompt reaches the person. `plan` says it's ahead, or maybe ahead, because `plan` doesn't run the fix
 * that might be enough. `apply` records only a prompt that showed.
 */
export type PromptWhen = "willPrompt" | "mayPrompt" | "prompted"

/** A warning about a step, recorded as its kind, so the report picks the words. */
export interface StepWarningRecord {
  kind: "missingTarget"
  target: string
}
