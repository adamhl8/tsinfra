import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { InspectResult, ToolOptions, ValidToolOptions } from "#core/session/handlers/shared/tool-call.ts"
import { runExecCommand, runInspectCommand, toolOptionsSchema } from "#core/session/handlers/shared/tool-call.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"
import type { Shell } from "#core/transport/shell.ts"

/** Tools that only read the host. A check function gets these, because it also runs during `plan`. */
export interface ReadTools {
  /** Reads from the host. Its command must not change what the script manages, because it also runs during `plan`. */
  read: Exec
  inspect: Inspect
}

/** Tools that can change the host. A fix or run function gets these. */
export interface ChangeTools {
  /** Runs a command that changes the host. */
  exec: Exec
  inspect: Inspect
}

/** Runs one command on the host and returns its stdout, trimmed. A non-zero exit throws. */
export type Exec = (cmd: string, options?: ToolOptions) => Promise<string>

/** Runs one command on the host and returns its output and exit code. A non-zero exit is an answer, not a failure. */
export type Inspect = (cmd: string, options?: ToolOptions) => Promise<InspectResult>

export type ToolName = keyof ReadTools | keyof ChangeTools

/** Returns a shell for one tool call, which records the call on its command. */
export type GetToolShell = (toolName: ToolName, toolOptions: ValidToolOptions) => Shell

/** What a tool is given: the name the script called it by, and where to get a shell for each call. */
interface ToolContext {
  toolName: ToolName
  getToolShell: GetToolShell
}

/** What the script gave a tool, once validated: its command, and every option, those for its shell included. */
interface ToolCall {
  cmd: string
  options: ValidToolOptions
}

/** Validates the command and options the script gave a tool. */
const validateToolCall = (toolName: ToolName, cmd: unknown, options: unknown): Result<ToolCall> => {
  const validCmd = validateInput(cmd, nonEmptyStringSchema, { inputLabel: "command", givenTo: toolName })
  if (isErr(validCmd)) return validCmd

  const validOptions = validateInput(options, toolOptionsSchema, { inputLabel: "options", givenTo: toolName })
  if (isErr(validOptions)) return validOptions

  return { cmd: validCmd, options: validOptions }
}

/** Runs one command for `read` or `exec` and returns its stdout, trimmed. A non-zero exit is an error. */
export const execCommand = async (ctx: ToolContext, cmd: unknown, options: unknown = {}): Promise<Result<string>> => {
  const { toolName, getToolShell } = ctx

  const toolCall = validateToolCall(toolName, cmd, options)
  if (isErr(toolCall)) return toolCall

  const shell = getToolShell(toolName, toolCall.options)
  return runExecCommand({ toolName, shell }, toolCall.cmd, toolCall.options)
}

/** Runs one command for `inspect` and returns its output and exit code. A non-zero exit is an answer, not an error. */
export const inspectCommand = async (
  ctx: ToolContext,
  cmd: unknown,
  options: unknown = {},
): Promise<Result<InspectResult>> => {
  const { toolName, getToolShell } = ctx

  const toolCall = validateToolCall(toolName, cmd, options)
  if (isErr(toolCall)) return toolCall

  const shell = getToolShell(toolName, toolCall.options)
  return runInspectCommand({ toolName, shell }, toolCall.cmd, toolCall.options)
}
