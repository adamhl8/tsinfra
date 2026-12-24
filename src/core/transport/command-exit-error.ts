import type { Result } from "ts-explicit-errors"
import { findCause, isErr } from "ts-explicit-errors"

import type { CommandOutput } from "#core/transport.ts"

/**
 * A command that failed with a non-zero exit code, with everything it printed. Keeps the name `Error`, because
 * `messageChain` puts any other name in front of the message.
 */
export class CommandExitError extends Error {
  /**
   * A short name for a command tsinfra wrote itself, like its record's, or for the ssh connection when ssh failed.
   * Unset for a script's command.
   */
  public readonly label: string | undefined
  /** What the command printed. The recorder replaces it with a masked copy. */
  public output: CommandOutput

  // oxlint-disable-next-line unicorn/custom-error-definition - a name of its own would show in every failure's message
  public constructor(output: CommandOutput, label: string | undefined) {
    super(`exited with code ${output.exitCode}`)
    this.label = label
    this.output = output
  }
}

/**
 * Returns what running a command printed, or what the failed ssh connection printed when ssh couldn't run it. Returns
 * nothing for a command that never started.
 */
export const getPrintedOutput = (output: Result<CommandOutput>): CommandOutput | undefined =>
  isErr(output) ? findCause(output, CommandExitError)?.output : output
