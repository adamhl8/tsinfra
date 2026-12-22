import { type } from "arktype"
import type { ExclusifyUnion } from "type-fest"

import type { ChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { changeStepResultSchema } from "#core/session/handlers/shared/change-step-result.ts"
import type { Change } from "#core/session/handlers/shared/change.ts"
import { changeSchema } from "#core/session/handlers/shared/change.ts"
import type { HandlerOptions } from "#core/session/handlers/shared/options/step.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"
import { envOptionsSchema } from "#core/shared/env-options.ts"

/** What makes a run run: the steps it follows, or `"always"`. */
export type RunTrigger = ChangeStepResult[] | "always"

// Accept steps that can change the host in `after`, including another run.
// Reject an empty array, because a run that follows nothing never runs, which is a mistake.
const runTriggerSchema = type
  .declare<RunTrigger>()
  .type(type("'always'").or(changeStepResultSchema.array().atLeastLength(1)))

// Forbid each kind of run's keys on the other, so a run can't take both a command and a prompt, or `env` with a prompt.
/** What a run does when it triggers: runs a command, or prompts a person to do the work. */
export type RunOptions = ExclusifyUnion<CommandRunOptions | PromptRunOptions>

/** What every run takes, whatever it does. */
interface RunTriggerOptions {
  /**
   * The results of the steps this run follows, so it runs when any of them changed. `"always"` runs it on every pass,
   * for upkeep with no trigger. In `plan` a run never runs, and reports changed when it would, so the plan shows it.
   */
  after: RunTrigger
}

/** A run that runs a command on the host. */
export interface CommandRunOptions extends EnvOptions, RunTriggerOptions {
  /** A command, or a function that runs several commands by calling `exec`. It only runs in `apply`. */
  command: Change
}

/** A run that prompts a person to do work nothing can check, like logging out and back in. */
export interface PromptRunOptions extends RunTriggerOptions {
  /** What a person does once the run triggers. Pressing Enter means it's done. It only prompts in `apply`. */
  prompt: string
}

const RUN_KEYS_MESSAGE = "a run takes a command or a prompt"
const BOTH_RUN_KEYS_MESSAGE = `${RUN_KEYS_MESSAGE}, not both`

const runTriggerOptionsSchema = type({ after: runTriggerSchema })
const commandRunOptionsSchema = envOptionsSchema
  .and(runTriggerOptionsSchema)
  .and({ command: changeSchema })
  .onUndeclaredKey("reject")
const promptRunOptionsSchema = runTriggerOptionsSchema.and({ prompt: nonEmptyStringSchema }).onUndeclaredKey("reject")

// Validate the options at runtime too, because a script can get past the types, like with `as` or a spread's extra key.
// Pick the branch by its key before validating it, so each branch's errors name only its own keys.
// Declare the output side, because the pipe takes any object.
export const runOptionsSchema = type.declare<RunOptions, { side: "out" }>().type(
  type("object").pipe((options, ctx) => {
    const hasCommand = Object.hasOwn(options, "command")
    const hasPrompt = Object.hasOwn(options, "prompt")
    if (hasCommand && hasPrompt) return ctx.error({ message: BOTH_RUN_KEYS_MESSAGE })
    if (hasCommand) return commandRunOptionsSchema(options)
    if (hasPrompt) return promptRunOptionsSchema(options)

    return ctx.error({ message: RUN_KEYS_MESSAGE })
  }),
)

/** The options the handler gets, after validation, for one kind of run or the other. */
export type ValidRunOptions = HandlerOptions<typeof runOptionsSchema.infer>
