import { type } from "arktype"
import type { DistributedOmit } from "type-fest"

import type { ChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { changeStepResultSchema } from "#core/session/handlers/shared/change-step-result.ts"
import type { ConvergeStepKind } from "#core/session/step.ts"
import { CONVERGE_STEP_KINDS } from "#core/session/step.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"
import { envOptionsSchema } from "#core/shared/env-options.ts"

/** The earlier steps a step depends on. Only steps that converge, because only they read the host's state, so not a run. */
export type StepNeeds = ChangeStepResult<ConvergeStepKind>[]

/** The `needs` of a step that gives none. */
export const NO_NEEDS: StepNeeds = []

const stepNeedsSchema = type
  .declare<StepNeeds>()
  .type(changeStepResultSchema.and({ kind: type.enumerated(...CONVERGE_STEP_KINDS) }).array())

/** The `needs` option, for a step that reads the host's state. */
export interface NeedsOptions {
  /**
   * Earlier steps this step depends on. In `plan`, the step waits instead of reading the host when one of them would
   * change or is waiting. A run's result can't be needed, so need the step that triggered the run instead.
   */
  needs?: StepNeeds
}

export const needsOptionsSchema = type.declare<NeedsOptions>().type({ "needs?": stepNeedsSchema })

/** The options that change how every command in a step runs, which `callStep` handles itself. */
export interface StepShellOptions extends StepSudoOptions, EnvOptions {}

/** A step's `sudo` option, which runs its commands as root. A host's only declares that its script uses sudo. */
export interface StepSudoOptions {
  /** Runs the step's commands as root, in `plan` as well as `apply`. */
  sudo?: boolean
}

const stepSudoOptionsSchema = type.declare<StepSudoOptions>().type({ "sudo?": "boolean" })

// Check only the step's shell options, because a step's handler validates the rest, and ArkType ignores keys it doesn't
// name. Set the defaults in a pipe, because ArkType only allows a default on a required key.
export const stepShellOptionsSchema = type
  .declare<StepShellOptions>()
  .type(stepSudoOptionsSchema.and(envOptionsSchema))
  .pipe(({ sudo = false, env = {}, secretEnv = {}, path = [] }) => ({ sudo, env, secretEnv, path }))

/** The shell options after validation, with their defaults set. */
export type ValidStepShellOptions = typeof stepShellOptionsSchema.infer

/**
 * Removes the options `callStep` handles from `T`, leaving the ones a step's handler validates. Keeps a union a union,
 * like a run's options, so a schema of one can declare it.
 */
export type HandlerOptions<T> = DistributedOmit<T, keyof StepShellOptions>
