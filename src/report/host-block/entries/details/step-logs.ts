import { firstBy } from "remeda"

import type { StepLogRecord, StepRecord } from "#core/recorder/records/step.ts"
import { getStepParts } from "#core/recorder/records/step.ts"
import type { ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import type { Detail, StepLog } from "#report/host-block.ts"
import { COMMANDS_LEVEL } from "#report/host-block/entries/details/commands.ts"
import { LOG_KIND_LEVELS } from "#report/host-block/entries/log.ts"

/**
 * Returns a step log with its kind's level, and its place among the step's commands from the commands' level.
 * `commandCount` is how many commands came before it in the step's entries.
 */
const toStepLog = (stepLogRecord: StepLogRecord, phase: ConvergePhase | undefined, commandCount: number): StepLog => {
  const { logKind, text } = stepLogRecord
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
  for (const { phase, entries } of getStepParts(stepRecord)) {
    for (const entry of entries) {
      if (entry.kind === "command") commandCount += 1
      else stepLogs.push(toStepLog(entry, phase, commandCount))
    }
  }

  const lowestLevelLog = firstBy(stepLogs, ({ from }) => from)
  if (lowestLevelLog === undefined) return []

  return [{ kind: "stepLogs", stepLogs, from: lowestLevelLog.from }]
}
