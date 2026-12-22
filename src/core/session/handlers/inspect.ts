import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { InputOptions, MaskOptions } from "#core/session/handlers/shared/options/command.ts"
import type { InspectResult } from "#core/session/handlers/shared/tool-call.ts"
import { runInspectCommand, validateToolCall } from "#core/session/handlers/shared/tool-call.ts"
import type { HandlerReturn } from "#core/session/step.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"

/** The options `h.inspect` takes. */
export interface InspectOptions extends EnvOptions, InputOptions, MaskOptions {}

/** Runs the `inspect` step, which runs the same command as the `inspect` tool and gives the script its result. */
export const handleInspect = async (
  ctx: HandlerContext<"inspect">,
  cmd: unknown,
  options: unknown = {},
): Promise<Result<HandlerReturn<"inspect", InspectResult>>> => {
  const { shell } = ctx.step
  const { recordOptions } = ctx.step.recorder

  const toolCall = validateToolCall("inspect", cmd, options)
  if (isErr(toolCall)) return toolCall
  // Record the options before running, because reading `input` can fail.
  const { input, maskOutput } = toolCall.options
  recordOptions({ input, maskOutput })

  const inspectResult = await runInspectCommand({ toolName: "inspect", shell }, toolCall)
  if (isErr(inspectResult)) return inspectResult

  return { status: "observed", value: inspectResult }
}
