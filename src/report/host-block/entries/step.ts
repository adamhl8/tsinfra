import type { FinishedStepRecord, StepRecord } from "#core/recorder/records/step.ts"
import type { StepNamedBy, StepStatus } from "#core/session/step.ts"
import { getNamedBy } from "#core/session/step.ts"
import type { Mode } from "#mode.ts"
import type { EntryName, EntryNameKind, FinishedStepEntry, StatusReason } from "#report/host-block.ts"
import { toStepDetails } from "#report/host-block/entries/details.ts"
import type { Verbosity } from "#report/verbosity.ts"

// Show a step that was already right, or only looked, from level 1, because it changed nothing on the host.
// Show a `resume` step from level 0, because it's rare, and it explains the follow-ups it triggers.
// Leave the mode out, because `getEntryLevel` moves a `ranAlways` run to level 1 in `plan`.
const ENTRY_LEVELS: Record<StepStatus, Verbosity> = {
  unchanged: 1,
  observed: 1,
  changed: 0,
  ran: 0,
  ranAlways: 0,
  ranFromOpenChanges: 0,
  waiting: 0,
  resume: 0,
}

// Treat a command or a path as a value, because it's the value the step works on, not a name the script made up.
const STEP_NAME_KINDS: Record<StepNamedBy, EntryNameKind> = {
  command: "value",
  path: "value",
  name: "step",
}

/**
 * Returns the level a step's entry shows from. A `ranAlways` run shows from level 1 in `plan`, because it runs on every
 * apply, so the plan has nothing new to say about it.
 */
const getEntryLevel = (status: StepStatus, mode: Mode): Verbosity =>
  mode === "plan" && status === "ranAlways" ? 1 : ENTRY_LEVELS[status]

/** Returns a step's name with the kind of name it is, which decides how it's styled. */
export const toStepName = ({ name, kind }: StepRecord): EntryName => ({
  text: name,
  kind: STEP_NAME_KINDS[getNamedBy(kind)],
})

/** Returns why a finished step has its status, for one that's waiting or `ranFromOpenChanges`. */
const toStatusReason = (stepRecord: FinishedStepRecord): StatusReason | undefined => {
  if (stepRecord.status === "waiting") return { kind: "needs", needs: stepRecord.waitingOn, from: 0 }
  if (stepRecord.status === "ranFromOpenChanges") return { kind: "triggeredByOpenChange", from: 0 }

  return undefined
}

/** Returns the entry of a step that finished. */
export const toFinishedStepEntry = (stepRecord: FinishedStepRecord, mode: Mode): FinishedStepEntry => {
  const { kind, status } = stepRecord

  const name = toStepName(stepRecord)
  const reason = toStatusReason(stepRecord)
  const details = toStepDetails(stepRecord, mode)
  const from = getEntryLevel(status, mode)

  return { name, kind, status, reason, details, from }
}
