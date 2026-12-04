import type { ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import { formatCommandLines, getToolWidth } from "#report/format/details/commands.ts"
import { formatStepLogLines } from "#report/format/details/step-logs.ts"
import { noteElement } from "#report/format/elements/asides.ts"
import {
  convergePhaseHeadingElement,
  headingElement,
  verifyAttemptHeadingElement,
} from "#report/format/elements/labels.ts"
import { INDENT } from "#report/format/layout.ts"
import type { ConvergeStepEntries, StepEntries, StepEntry, VerifyAttempt } from "#report/host-block.ts"
import { flattenStepEntries } from "#report/host-block.ts"

/** Formats a step entry as its lines: a command's, or a step log's with its tag padded to the tool column. */
const formatStepEntryLines = (stepEntry: StepEntry, toolWidth: number): string[] =>
  stepEntry.kind === "command" ? formatCommandLines(stepEntry, toolWidth) : formatStepLogLines(stepEntry, toolWidth)

/** Formats a list of step entries as their lines, `depth` levels in. */
const formatIndentedEntryLines = (entries: StepEntry[], toolWidth: number, depth: number): string[] =>
  entries
    .flatMap((stepEntry) => formatStepEntryLines(stepEntry, toolWidth))
    .map((line) => `${INDENT.repeat(depth)}${line}`)

/** Returns the note that stands in for the verify attempts that matched the attempt before them, like `1 more time`. */
const toRepeatedAttemptsNote = (repeatCount: number): string => {
  const times = repeatCount === 1 ? "time" : "times"
  return `same as the verify attempt before, ${repeatCount} more ${times}`
}

/**
 * Formats a phase's heading, then its entries one level past it. Formats nothing for a phase with no entries, like the
 * fix of a step that was already right, because nothing goes under its heading.
 */
const formatPhaseLines = (phase: ConvergePhase, entries: StepEntry[], toolWidth: number): string[] => {
  if (entries.length === 0) return []

  return [`${INDENT}${convergePhaseHeadingElement(phase)}`, ...formatIndentedEntryLines(entries, toolWidth, 2)]
}

/**
 * Formats a verify attempt's entries, under its number's heading when it has one, then a note for the attempts left out
 * after it. The note sits at the attempts' headings' level, so it reads as standing in for whole attempts.
 */
const formatVerifyAttemptLines = (verifyAttempt: VerifyAttempt, toolWidth: number): string[] => {
  const { number, entries, repeatCount } = verifyAttempt
  const repeatNote = noteElement(toRepeatedAttemptsNote(repeatCount))
  const repeatLines = repeatCount === 0 ? [] : [`${INDENT.repeat(2)}${repeatNote}`]
  if (number === undefined) return [...formatIndentedEntryLines(entries, toolWidth, 2), ...repeatLines]

  return [
    `${INDENT.repeat(2)}${verifyAttemptHeadingElement(number)}`,
    ...formatIndentedEntryLines(entries, toolWidth, 3),
    ...repeatLines,
  ]
}

/** Formats the verify phase's heading, then each attempt under it. Formats nothing when the step made no attempt. */
const formatVerifyLines = (verifyAttempts: VerifyAttempt[], toolWidth: number): string[] => {
  if (verifyAttempts.length === 0) return []

  const attemptLines = verifyAttempts.flatMap((verifyAttempt) => formatVerifyAttemptLines(verifyAttempt, toolWidth))
  return [`${INDENT}${convergePhaseHeadingElement("verify")}`, ...attemptLines]
}

/** Formats a converge step's entries under a heading for each phase that has any. */
const formatConvergeEntryLines = (convergeStepEntries: ConvergeStepEntries, toolWidth: number): string[] => {
  const { check, fix, verify } = convergeStepEntries
  return [
    ...formatPhaseLines("check", check, toolWidth),
    ...formatPhaseLines("fix", fix, toolWidth),
    ...formatVerifyLines(verify, toolWidth),
  ]
}

/**
 * Formats a step's entries under a `commands:` heading, with the step logs among the commands: a converge step's under
 * a heading for each phase, and a direct step's as one list. Pads the tools across every command, so the prompts line
 * up across the phases.
 */
export const formatStepEntries = (stepEntries: StepEntries): string[] => {
  const commands = flattenStepEntries(stepEntries).filter((entry) => entry.kind === "command")
  const toolWidth = getToolWidth(commands)
  const entryLines = stepEntries.isConvergeStep
    ? formatConvergeEntryLines(stepEntries, toolWidth)
    : formatIndentedEntryLines(stepEntries.entries, toolWidth, 1)
  return [headingElement("commands"), ...entryLines]
}
