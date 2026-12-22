import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { ValidToolCommandOptions } from "#core/session/handlers/shared/options/tool-command.ts"
import type { InspectResult, ToolOptions } from "#core/session/handlers/shared/tool-call.ts"
import { runInspectCommand } from "#core/session/handlers/shared/tool-call.ts"
import type { HandlerReturn } from "#core/session/step.ts"

/** The options `h.inspect` takes, which are a tool's, because the step runs the same command as the `inspect` tool. */
export type InspectOptions = ToolOptions

/** Runs the `inspect` step, which runs the same command as the `inspect` tool and gives the script its result. */
export const handleInspect = async (
  ctx: HandlerContext<"inspect">,
  options: ValidToolCommandOptions,
): Promise<Result<HandlerReturn<"inspect", InspectResult>>> => {
  // Take the command from the step's name, because an inspect is named by its command.
  const { name: cmd, shell } = ctx.step
  const { recordOptions } = ctx.step.recorder

  // Record the options before running, because reading `input` can fail.
  const { input, maskOutput } = options
  recordOptions({ input, maskOutput })

  const inspectResult = await runInspectCommand({ toolName: "inspect", shell }, cmd, options)
  if (isErr(inspectResult)) return inspectResult

  return { status: "observed", value: inspectResult }
}
