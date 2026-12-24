import type { ToolName } from "#core/session/handlers/tools.ts"
import { styleAccent, styleError, styleMuted, styleValue } from "#styles.ts"

const COMMAND_PROMPT = "$ "
// Match a shell's default continuation prompt, which marks a command's later lines the same way.
const CONTINUATION_PROMPT = "> "

/** One of the streams a command prints to. */
export type StreamName = "stdout" | "stderr"

// Show stdout in the value color, because it came from the host, and stderr in the error color.
const STREAM_STYLES: Record<StreamName, (line: string) => string> = { stdout: styleValue, stderr: styleError }

/** Formats the `$ ` before a command in the accent color, so it only ever means that a command starts there. */
export const commandPromptElement = (): string => styleAccent(COMMAND_PROMPT)

/**
 * Formats the `> ` before a command's later lines in the prompt's color, so every line of a command is marked, and
 * nothing under it reads as part of it.
 */
export const continuationPromptElement = (): string => styleAccent(CONTINUATION_PROMPT)

/**
 * Formats the tool whose call ran a command in parentheses, like `(exec)`, muted the way a step's kind is, because it
 * says where a command came from the way a kind says what a step is.
 */
export const toolElement = (toolName: ToolName): string => styleMuted(`(${toolName})`)

/**
 * Formats a command a step ran as its lines, muted so the commands read as background next to the details. Shows a
 * command tsinfra wrote by its label in angle brackets, like `<file details script>`, because its text is tsinfra's
 * code, not the script's. Angle brackets mark text that isn't shown, as in the record's `<content as base64>`.
 */
export const commandLineElements = ({ cmd, label }: { cmd: string; label: string | undefined }): string[] => {
  const text = label === undefined ? cmd : `<${label}>`
  return text.split("\n").map((line) => styleMuted(line))
}

/** Formats a line of the command whose output explains a failure, in the value color, because it's the script's. */
export const failureCommandLineElement = (line: string): string => styleValue(line)

/** Formats a line a command printed to a stream, in the stream's color. */
export const streamLineElement = (streamName: StreamName, line: string): string => STREAM_STYLES[streamName](line)

/** Formats a line of a run's output in the value color, like stdout, because that's where it usually comes from. */
export const runOutputLineElement = (line: string): string => styleValue(line)
