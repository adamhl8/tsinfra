import { uniqueWith } from "remeda"

import { layoutRowsInOwnColumn } from "#report/format/layout.ts"
import { formatLogRow } from "#report/format/log.ts"
import type { StepLog } from "#report/host-block.ts"

const isSameLog = (a: StepLog, b: StepLog): boolean => a.logKind === b.logKind && a.text === b.text

/**
 * Formats a step log as its lines, in a column of its own, so its text's later lines go under its first and a long
 * label doesn't push the entry's other values right. Pads its tag to `tagWidth`, like `formatLogRow`.
 */
export const formatStepLogLines = (stepLog: StepLog, tagWidth: number): string[] =>
  layoutRowsInOwnColumn([formatLogRow(stepLog, tagWidth)])

/**
 * Formats the step logs that show as rows under the step, each distinct one once, in the order it was first logged. A
 * check that logs the same thing before and after the fix shows it once.
 */
export const formatStepLogRows = (stepLogs: StepLog[]): string[] => {
  const rowLogs = stepLogs.filter(({ amongCommands }) => amongCommands === undefined)
  const distinctLogs = uniqueWith(rowLogs, isSameLog)
  return distinctLogs.flatMap((stepLog) => formatStepLogLines(stepLog, 0))
}
