import { formatCommandOutputLines } from "#report/format/details/command-output.ts"
import { formatStepOptions } from "#report/format/details/step-options.ts"
import {
  commandLineElements,
  commandPromptElement,
  continuationPromptElement,
  toolElement,
} from "#report/format/elements/commands.ts"
import { headingElement } from "#report/format/elements/labels.ts"
import { INDENT } from "#report/format/layout.ts"
import type { Command } from "#report/host-block.ts"
import { getMaxWidth, padToWidth } from "#report/utils.ts"

// Start a command's options and output rows under its text, past the prompt.
const COMMAND_TEXT_INDENT = " ".repeat(getMaxWidth([commandPromptElement()]))

/**
 * Formats a command as its lines, like `$ cat /etc/hostname`, after its tool when a tool call ran it, then the call's
 * options and what it printed, one level past its text. Starts a command's later lines with a continuation prompt under
 * its first prompt.
 */
export const formatCommandLines = (command: Command, toolWidth: number): string[] => {
  const { toolName, options, output } = command
  // Pad every tool to `toolWidth`, so every prompt lines up, and leave the column out when no command has a tool.
  const toolColumn = toolWidth === 0 ? "" : `${padToWidth(toolName ? toolElement(toolName) : "", toolWidth)} `
  const promptIndent = " ".repeat(toolColumn === "" ? 0 : toolWidth + 1)
  const textIndent = `${promptIndent}${COMMAND_TEXT_INDENT}`

  const commandLines = commandLineElements(command).map((textLine, index) => {
    const lineStart =
      index === 0 ? `${toolColumn}${commandPromptElement()}` : `${promptIndent}${continuationPromptElement()}`
    return `${lineStart}${textLine}`
  })
  const detailIndent = `${textIndent}${INDENT}`
  const optionsLines = options.length > 0 ? formatStepOptions(options).map((row) => `${detailIndent}${row}`) : []
  const outputLines = output === undefined ? [] : formatCommandOutputLines(output, detailIndent)
  return [...commandLines, ...optionsLines, ...outputLines]
}

/** Returns the width of the widest tool among `commands`, or 0 when none has one. */
export const getToolWidth = (commands: Command[]): number => {
  const tools = commands.flatMap(({ toolName }) => (toolName === undefined ? [] : [toolElement(toolName)]))
  return getMaxWidth(tools)
}

/** Formats commands under a `commands:` heading, in the order they ran, with their tools padded so the prompts line up. */
export const formatCommands = (commands: Command[]): string[] => {
  const toolWidth = getToolWidth(commands)
  const commandLines = commands.flatMap((command) => formatCommandLines(command, toolWidth))
  return [headingElement("commands"), ...commandLines.map((line) => `${INDENT}${line}`)]
}
