import { type } from "arktype"

import type { HandlerContext } from "#core/session/context.ts"
import type { ChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { changeStepResultSchema } from "#core/session/handlers/shared/change-step-result.ts"
import type { StepStatusOf } from "#core/session/step.ts"

/** What makes a run run: the steps it follows, or `"always"`. */
export type RunTrigger = ChangeStepResult[] | "always"

// Accept steps that can change the host in `after`, including another run.
// Reject an empty array, because a run that follows nothing never runs, which is a mistake.
export const runTriggerSchema = type
  .declare<RunTrigger>()
  .type(type("'always'").or(changeStepResultSchema.array().atLeastLength(1)))

/** The statuses a run's trigger gives it, before `withChangeStepResult` can make an `unchanged` one `resume`. */
type TriggerStatus = Exclude<StepStatusOf<"run">, "resume">

/**
 * Returns the run's status from its trigger: `ranAlways` for `"always"`, or when every step in `after` that changed in
 * this pass is `ranAlways`, `ran` when any other step in `after` changed in this pass, `ranFromOpenChanges` when a step
 * in `after` has an open change missing this run, and `unchanged` otherwise.
 */
export const evaluateTrigger = (ctx: HandlerContext<"run">, after: RunTrigger): TriggerStatus => {
  const { savedStateManager, stepHistory } = ctx.host
  const { name: stepName } = ctx.step
  const { changedNames, ranAlwaysNames } = stepHistory
  if (after === "always") return "ranAlways"

  // Check `changedNames`, not `changed`, because `changed` is the script's value, not whether the step changed.
  // The script's `changed` is also true when the step's change is still open from an earlier apply.
  const changedFollowedSteps = after.filter(({ name }) => changedNames.has(name))
  if (changedFollowedSteps.length > 0) {
    // Mark a run `ranAlways` when it follows only runs that run on every pass, because it then runs on every pass too.
    const isTriggeredOnlyByRanAlways = changedFollowedSteps.every(({ name }) => ranAlwaysNames.has(name))
    return isTriggeredOnlyByRanAlways ? "ranAlways" : "ran"
  }

  // Mark a run its open changes trigger `ranFromOpenChanges`, because no step in `after` changed in this pass.
  // Only changes still open from an earlier apply trigger it.
  const followedStepNames = after.map(({ name }) => name)
  const isMissingFromOpenChanges =
    savedStateManager.getOpenChangesMissingFollowUp(stepName, followedStepNames).length > 0
  return isMissingFromOpenChanges ? "ranFromOpenChanges" : "unchanged"
}
