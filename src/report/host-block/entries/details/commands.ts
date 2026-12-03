import { isErr } from "ts-explicit-errors"

import type { CommandRecord } from "#core/recorder/records/command.ts"
import type { StepRecord } from "#core/recorder/records/step.ts"
import { getStepCommands, getStepEntries, getStepParts } from "#core/recorder/records/step.ts"
import type { ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import type { StepNamedBy } from "#core/session/step.ts"
import { getNamedBy } from "#core/session/step.ts"
import type { Command, CommandOutputDetail, Detail } from "#report/host-block.ts"
import { toStepOptions } from "#report/host-block/entries/details/step-options.ts"
import type { Verbosity } from "#report/verbosity.ts"

// List the commands and the step logs among them from level 2, because they say how the work was done, which
// matters only when looking closely.
export const COMMANDS_LEVEL: Verbosity = 2
// Show what each command printed, and its phase, from level 3, because it's the most detail there is, for when
// something looks wrong.
const OUTPUT_LEVEL: Verbosity = 3

// List no commands for a step named by its command, because its name already shows it.
const LISTS_COMMANDS: Record<StepNamedBy, boolean> = {
  command: false,
  path: true,
  name: true,
}

/** Returns what a command printed: its exit code and both streams, or the error it failed with when it couldn't run. */
const toCommandOutputDetail = (output: NonNullable<CommandRecord["output"]>): CommandOutputDetail => {
  if (isErr(output)) return { kind: "failed", error: output }

  const { exitCode, stdout, stderr } = output
  return { kind: "exited", exitCode, stdout, stderr }
}

/**
 * Returns a command with the tool whose call ran it and the options that call set, and what it printed as a piece of
 * its own, from level 3, when each was recorded.
 */
const toCommand = (commandRecord: CommandRecord, phase: ConvergePhase | undefined): Command => {
  const { cmd, label, toolCall, output } = commandRecord
  const options = toolCall === undefined ? [] : toStepOptions(toolCall.options)
  const outputPiece = output && { ...toCommandOutputDetail(output), from: OUTPUT_LEVEL }
  return { cmd, label, toolName: toolCall?.toolName, options, phase, output: outputPiece }
}

/** Returns `commands` as one commands detail, in the order they ran, with phase headings from level 3. */
const toCommandsDetail = (commands: Command[]): Detail => ({
  kind: "commands",
  commands,
  phaseHeadings: { from: OUTPUT_LEVEL },
  from: COMMANDS_LEVEL,
})

/** Returns the commands preparation ran as one commands detail, which has no phases. */
export const toPreparationCommandsDetail = (commandRecords: CommandRecord[]): Detail => {
  const commands = commandRecords.map((commandRecord) => toCommand(commandRecord, undefined))
  return toCommandsDetail(commands)
}

/** Returns the commands of a step's parts, each with its part's phase, in the order they ran. */
const toStepCommands = (stepRecord: StepRecord): Command[] =>
  getStepParts(stepRecord).flatMap(({ phase, entries }) =>
    entries.flatMap((entry) => (entry.kind === "command" ? [toCommand(entry, phase)] : [])),
  )

/**
 * Returns the commands a step ran as one detail. A read or inspect step lists none, so it gets what its one command
 * printed instead, from level 3.
 */
export const toStepCommandsDetails = (stepRecord: StepRecord): Detail[] => {
  if (LISTS_COMMANDS[getNamedBy(stepRecord.kind)]) {
    // Give a step that only logged the detail too, because its step logs show among its commands.
    const isListed = getStepEntries(stepRecord).length > 0
    if (!isListed) return []

    const commands = toStepCommands(stepRecord)
    return [toCommandsDetail(commands)]
  }

  const outputs = getStepCommands(stepRecord).flatMap(({ output }) => (output === undefined ? [] : [output]))
  return outputs.map((output) => ({ kind: "commandOutput", output: toCommandOutputDetail(output), from: OUTPUT_LEVEL }))
}
