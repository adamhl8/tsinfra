import { isErr } from "ts-explicit-errors"

import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { Command, CommandOutputDetail, Detail } from "#report/host-block.ts"
import { toStepOptions } from "#report/host-block/entries/details/step-options.ts"
import type { Verbosity } from "#report/verbosity.ts"

// List commands from level 2, because they say how the work was done, which matters only when looking closely.
export const COMMANDS_LEVEL: Verbosity = 2
// Show what each command printed from level 3, because it's the most detail there is, for when something looks wrong.
export const OUTPUT_LEVEL: Verbosity = 3

/** Returns what a command printed: its exit code and both streams, or the error it failed with when it couldn't run. */
export const toCommandOutputDetail = (output: NonNullable<CommandRecord["output"]>): CommandOutputDetail => {
  if (isErr(output)) return { kind: "failed", error: output }

  const { exitCode, stdout, stderr } = output
  return { kind: "exited", exitCode, stdout, stderr }
}

/**
 * Returns a command with the tool whose call ran it and the options that call set, and what it printed as a piece of
 * its own, from level 3, when each was recorded.
 */
export const toCommand = (commandRecord: CommandRecord): Command => {
  const { cmd, label, toolCall, output } = commandRecord
  const options = toolCall === undefined ? [] : toStepOptions(toolCall.options)
  const outputPiece = output && { ...toCommandOutputDetail(output), from: OUTPUT_LEVEL }
  return { kind: "command", cmd, label, toolName: toolCall?.toolName, options, output: outputPiece }
}

/** Returns commands no step ran as one commands detail, in the order they ran. */
export const toCommandsDetail = (commandRecords: CommandRecord[]): Detail => {
  const commands = commandRecords.map((commandRecord) => toCommand(commandRecord))
  return { kind: "commands", commands, from: COMMANDS_LEVEL }
}
