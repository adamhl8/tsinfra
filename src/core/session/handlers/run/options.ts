import { type } from "arktype"

import type { ChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { changeStepResultSchema } from "#core/session/handlers/shared/change-step-result.ts"
import type { Change } from "#core/session/handlers/shared/change.ts"
import { changeSchema } from "#core/session/handlers/shared/change.ts"
import type { EnvOptions } from "#core/session/handlers/shared/options/command.ts"
import type { HandlerOptions } from "#core/session/handlers/shared/options/step.ts"

/** What makes a run run: the steps it follows, or `"always"`. */
export type RunTrigger = ChangeStepResult[] | "always"

// Accept steps that can change the host in `after`, including another run.
// Reject an empty array, because a run that follows nothing never runs, which is a mistake.
const runTriggerSchema = type
  .declare<RunTrigger>()
  .type(type("'always'").or(changeStepResultSchema.array().atLeastLength(1)))

export interface RunOptions extends EnvOptions {
  /**
   * The results of the steps this run follows, so it runs when any of them changed. `"always"` runs it on every pass,
   * for upkeep with no trigger. In `plan` a run never runs, and reports changed when it would, so the plan shows it.
   */
  after: RunTrigger
  /** A command, or a function that runs several commands by calling `exec`. It only runs in `apply`. */
  command: Change
}

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
export const runOptionsSchema = type.declare<HandlerOptions<RunOptions>>().type({
  after: runTriggerSchema,
  command: changeSchema,
})
