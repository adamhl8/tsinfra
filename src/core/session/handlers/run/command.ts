import { type } from "arktype"
import type { Result } from "ts-explicit-errors"
import { attempt, err, isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { ChangeTools } from "#core/session/handlers/tools.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"
import { describeType } from "#core/utils.ts"

/** A run's command: a command, or a function that runs several commands by calling `exec`. */
export type RunCommand = string | RunFunction

/**
 * A `RunCommand` as a function: it gets `ChangeTools`, and runs its commands by calling `exec`. The string it returns
 * is the run's output, and one that returns nothing has none.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type - a function declared to return nothing is a `Promise<void>`
export type RunFunction = (tools: ChangeTools) => Promise<string | void>

// Type the function as a `RunFunction`, because only "is a function" can be validated at runtime.
export const runCommandSchema = type
  .declare<RunCommand>()
  .type(nonEmptyStringSchema.or(type("Function").as<RunFunction>()))

/** Calls the script's `runFunction`, catches what it throws, and returns its string, or nothing when it has none. */
const callRunFunction = async (
  runFunction: RunFunction,
  changeTools: ChangeTools,
): Promise<Result<string | undefined>> => {
  // Wrap the value, because `attempt` would treat a returned `Error` as a thrown one.
  const returned = await attempt(async () => ({ value: await runFunction(changeTools) }))
  if (isErr(returned)) return returned

  // Take the value as `unknown`, because a script can get past the types and return anything.
  const value: unknown = returned.value
  if (value === undefined || typeof value === "string") return value

  const problem = err(`must be a string or nothing (was ${describeType(value)})`, undefined)
  return err("failed to validate the value the command returned", problem)
}

/**
 * Runs a run's `command`, or calls the script's function with its tools, and returns the run's output: the command's
 * stdout or the string the function returned, trimmed. Returns nothing when that's blank.
 */
export const runCommand = async (
  ctx: HandlerContext<"run">,
  command: RunCommand,
): Promise<Result<string | undefined>> => {
  const { shell, tools } = ctx.step
  const { changeTools } = tools

  const output = typeof command === "function" ? await callRunFunction(command, changeTools) : await shell.exec(command)
  if (isErr(output)) return output

  const trimmedOutput = output?.trim()
  return trimmedOutput === "" ? undefined : trimmedOutput
}
