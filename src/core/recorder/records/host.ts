import type { HostOptions } from "#core/hosts/host.ts"
import type { NamedFact } from "#core/hosts/prepare/host-details/facts.ts"
import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { HostFailureRecord } from "#core/recorder/records/host/failure.ts"
import type { LogRecord } from "#core/recorder/records/log.ts"
import type { OptionsRecord } from "#core/recorder/records/options.ts"
import type { FinishedStepRecord, StepRecord } from "#core/recorder/records/step.ts"

/** Returns a new, empty record for the host `name` on `target`, which preparation and the session both record on. */
export const createHostRecord = (name: string, target: string): HostRecord => ({
  name,
  target,
  options: {},
  preparationCommands: [],
  runningStep: undefined,
  entries: [],
  warnings: [],
  failure: undefined,
})

/** Returns the records of the steps a host finished, in order, without the host logs between them. */
export const getFinishedStepRecords = (hostRecord: HostRecord): FinishedStepRecord[] =>
  hostRecord.entries.filter((entry) => entry.kind !== "hostLog")

export interface HostRecord {
  name: string
  target: string
  /**
   * The options the host set, by name. Each is left out when it's at its default, and the sudo password and each secret
   * value are `[MASKED]`.
   */
  options: OptionsRecord<HostOptions>
  /** Every command preparation ran on the host, before its script ran. */
  preparationCommands: CommandRecord[]
  /** The step that's running, until it finishes and joins `entries`, or fails and becomes the failure's. */
  runningStep: StepRecord | undefined
  /**
   * Every step that finished, and every host log, in the order the script made them. The step that failed is the
   * failure's.
   */
  entries: HostEntryRecord[]
  /** What tsinfra found about the whole host that worked but needs a look, from its preparation, each time it found it. */
  warnings: HostWarningRecord[]
  /** The host's one failure, if it failed, and where it came from. */
  failure: HostFailureRecord | undefined
}

/** One entry of a host's record: a step that finished, or a host log. */
export type HostEntryRecord = FinishedStepRecord | HostLogRecord

/** A host log: one the script logged outside a step, which the report shows between the steps around it. */
export interface HostLogRecord extends LogRecord {
  kind: "hostLog"
}

/** A warning about the whole host, recorded as its kind, so the report picks the words. */
export interface HostWarningRecord {
  kind: "unknownFact"
  fact: NamedFact
  value: string
}
