import { firstBy } from "remeda"

import type { StepLogRecord, StepRecord } from "#core/recorder/records/step.ts"
import type { LogKind } from "#core/session/handlers/log.ts"
import type { Detail, StepLog } from "#report/host-block.ts"
import { COMMANDS_LEVEL } from "#report/host-block/entries/details/commands.ts"
import type { Verbosity } from "#report/verbosity.ts"

/**
 * The level each kind of log shows from, a host log or a step log: a warning from 0, like a step's warning, and an info
 * from 1, with the steps that were already right.
 */
export const LOG_KIND_LEVELS: Record<LogKind, Verbosity> = {
  info: 1,
  warn: 0,
}

/**
 * Returns a step log with its kind's level, and its place among the step's commands from the commands' level.
 * `commandCount` is how many commands came before it in the step's entries.
 */
const toStepLog = (stepLogRecord: StepLogRecord, commandCount: number): StepLog => {
  const { logKind, text, phase } = stepLogRecord
  return {
    logKind,
    text,
    phase,
    commandCount,
    amongCommands: { from: COMMANDS_LEVEL },
    from: LOG_KIND_LEVELS[logKind],
  }
}

/**
 * Returns a step's logs as one detail, every one it logged, or none when it logged none. The detail shows from the
 * lowest level any of its logs shows from.
 */
export const toStepLogsDetails = (stepRecord: StepRecord): Detail[] => {
  const stepLogs: StepLog[] = []
  let commandCount = 0
  for (const entry of stepRecord.entries) {
    if (entry.kind === "command") commandCount += 1
    else stepLogs.push(toStepLog(entry, commandCount))
  }

  const lowestLevelLog = firstBy(stepLogs, ({ from }) => from)
  if (lowestLevelLog === undefined) return []

  return [{ kind: "stepLogs", stepLogs, from: lowestLevelLog.from }]
}
