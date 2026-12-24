import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import type { HostFailureRecord, UnownedFailureRecord } from "#core/recorder/records/host/failure.ts"
import type { Detail, EntryName, HostFailureEntry } from "#report/host-block.ts"
import {
  toHostFunctionFailureDetails,
  toPreparationFailureDetails,
  toSavedStateFailureDetails,
  toStepFailureDetails,
} from "#report/host-block/entries/details.ts"
import { toCommandFailureOutputDetails } from "#report/host-block/entries/details/failure-output.ts"
import { toHintDetails } from "#report/host-block/entries/details/hint.ts"
import { toStepName } from "#report/host-block/entries/step.ts"

/** Returns what only its own kind of failure shows, for a failure no step owns. */
const toUnownedFailureKindDetails = (failure: UnownedFailureRecord, preparationCommands: CommandRecord[]): Detail[] => {
  if (failure.kind === "preparation") return toPreparationFailureDetails(preparationCommands)
  if (failure.kind === "host fn") return toHostFunctionFailureDetails()
  return toSavedStateFailureDetails()
}

/**
 * Returns what a failure no step owns shows under its error, before any hints: what the failed command printed, then
 * what its kind shows.
 */
const toUnownedFailureDetails = (failure: UnownedFailureRecord, preparationCommands: CommandRecord[]): Detail[] => [
  ...toCommandFailureOutputDetails(failure.error),
  ...toUnownedFailureKindDetails(failure, preparationCommands),
]

/** Returns the entry of the host's failure: a step's, or one no step owns. */
export const toHostFailureEntry = (failure: HostFailureRecord, hostRecord: HostRecord): HostFailureEntry => {
  const { target, preparationCommands } = hostRecord
  // Show the hints last under every kind of failure, because they say how to fix it.
  const hintDetails = toHintDetails(failure.hints)

  if (failure.kind === "step") {
    const { stepRecord, error } = failure
    const name = toStepName(stepRecord)
    const stepFailureDetails = toStepFailureDetails(stepRecord, error)
    const details = [...stepFailureDetails, ...hintDetails]
    return { name, kind: stepRecord.kind, status: "failed", details, error, from: 0 }
  }

  const { kind, error } = failure
  // Leave a host function failure unnamed, because the host function runs on the control machine, not the target.
  // The block's header already names the host.
  // Name a failure from work tsinfra did on the host after the host's target, because the kind already says what failed.
  const name: EntryName | undefined = kind === "host fn" ? undefined : { text: target, kind: "value" }
  const unownedFailureDetails = toUnownedFailureDetails(failure, preparationCommands)
  const details = [...unownedFailureDetails, ...hintDetails]
  return { name, kind, status: "failed", details, error, from: 0 }
}
