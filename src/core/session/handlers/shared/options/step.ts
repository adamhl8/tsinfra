import { type } from "arktype"
import type { DistributedOmit } from "type-fest"

import type { ChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { changeStepResultSchema } from "#core/session/handlers/shared/change-step-result.ts"
import type { ConvergeStepKind } from "#core/session/step.ts"
import { CONVERGE_STEP_KINDS } from "#core/session/step.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"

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

/** The options that change how every command in a step runs, which `callStep` sets the step's shells up with. */
export interface StepShellOptions extends StepSudoOptions, EnvOptions {}

/** The shell options after validation, with their defaults set. */
export type ValidStepShellOptions = Required<StepShellOptions>

/** The options `T` without the shell options, which are the ones a handler gets. Keeps a union a union, like a run's. */
export type HandlerOptions<T> = DistributedOmit<T, keyof StepShellOptions>

/** Splits a step's validated options into its shell options, with their defaults set, and the ones its handler gets. */
export const splitStepOptions = <T extends StepShellOptions>(validOptions: T) => {
  const { sudo = false, env = {}, secretEnv = {}, path = [], ...handlerOptions } = validOptions
  const shellOptions: ValidStepShellOptions = { sudo, env, secretEnv, path }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion - TypeScript types the rest of a generic as an `Omit`, which would merge a union's members
  return { shellOptions, handlerOptions: handlerOptions as HandlerOptions<T> }
}

/** A step's `sudo` option, which runs its commands as root. A host's only declares that its script uses sudo. */
export interface StepSudoOptions {
  /** Runs the step's commands as root, in `plan` as well as `apply`. */
  sudo?: boolean
}

export const stepSudoOptionsSchema = type.declare<StepSudoOptions>().type({ "sudo?": "boolean" })
