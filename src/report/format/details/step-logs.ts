import { uniqueWith } from "remeda"

import type { AlignedRow } from "#report/format/details/shared/aligned-row.ts"
import { logTextElement, stepLogLabelElement } from "#report/format/elements/logs.ts"
import { LOG_KIND_WORDS } from "#report/format/host-log.ts"
import { layoutRowsInOwnColumn } from "#report/format/layout.ts"
import type { StepLog } from "#report/host-block.ts"
import { splitLines } from "#report/utils.ts"

const isSameLog = (a: StepLog, b: StepLog): boolean => a.logKind === b.logKind && a.text === b.text

/** Formats a step log as a row of its kind's label and its text. */
const formatStepLogRow = (stepLog: StepLog): AlignedRow => {
  const { logKind, text } = stepLog
  const label = `${stepLogLabelElement(logKind, LOG_KIND_WORDS[logKind])} `
  const valueLines = splitLines(text).map((line) => logTextElement(line))
  return { kind: "value", label, valueLines }
}

/**
 * Formats a step log as its lines, in a column of its own, so its text's later lines go under its first and a long
 * label doesn't push the entry's other values right.
 */
export const formatStepLogLines = (stepLog: StepLog): string[] => layoutRowsInOwnColumn([formatStepLogRow(stepLog)])

/**
 * Formats the step logs that show as rows under the step, each distinct one once, in the order it was first logged. A
 * check that logs the same thing before and after the fix shows it once.
 */
export const formatStepLogRows = (stepLogs: StepLog[]): string[] => {
  const rowLogs = stepLogs.filter(({ amongCommands }) => amongCommands === undefined)
  const distinctLogs = uniqueWith(rowLogs, isSameLog)
  return distinctLogs.flatMap((stepLog) => formatStepLogLines(stepLog))
}
