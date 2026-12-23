import { type } from "arktype"
import type { Result } from "ts-explicit-errors"
import { attempt, isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { ChangeTools } from "#core/session/handlers/tools.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"

/** A run's command: a command, or a function that runs several commands by calling `exec`. */
export type RunCommand = string | RunFunction

/** A `RunCommand` as a function: it gets `ChangeTools`, and runs its commands by calling `exec`. */
export type RunFunction = (tools: ChangeTools) => Promise<void>

// Type the function as a `RunFunction`, because only "is a function" can be validated at runtime.
export const runCommandSchema = type
  .declare<RunCommand>()
  .type(nonEmptyStringSchema.or(type("Function").as<RunFunction>()))

/** Runs a run's `command`, or calls the script's function with its tools and catches what it throws. */
export const runCommand = async (ctx: HandlerContext<"run">, command: RunCommand): Promise<Result> => {
  const { shell, tools } = ctx.step
  const { changeTools } = tools

  // Discard what the function returns, because `attempt` would treat a returned `Error` as a thrown one.
  // Only a throw fails a run.
  if (typeof command === "function") {
    return attempt(async () => {
      await command(changeTools)
    })
  }

  const stdout = await shell.exec(command)
  if (isErr(stdout)) return stdout
}
