import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { ValidToolCommandOptions } from "#core/session/handlers/shared/options/tool-command.ts"
import type { ToolOptions } from "#core/session/handlers/shared/tool-call.ts"
import { runExecCommand } from "#core/session/handlers/shared/tool-call.ts"
import type { HandlerReturn } from "#core/session/step.ts"

/** The options `h.read` takes, which are a tool's, because the step runs the same command as the `read` tool. */
export type ReadOptions = ToolOptions

/** Runs the `read` step, which runs the same command as the `read` tool and gives the script its stdout. */
export const handleRead = async (
  ctx: HandlerContext<"read">,
  options: ValidToolCommandOptions,
): Promise<Result<HandlerReturn<"read", string>>> => {
  // Take the command from the step's name, because a read is named by its command.
  const { name: cmd, shell } = ctx.step
  const { recordOptions } = ctx.step.recorder

  // Record the options before running, because reading `input` can fail.
  const { input, maskOutput } = options
  recordOptions({ input, maskOutput })

  const stdout = await runExecCommand({ toolName: "read", shell }, cmd, options)
  if (isErr(stdout)) return stdout

  return { status: "observed", value: stdout }
}
