import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { LogRecorder } from "#core/recorder/session-recorder.ts"
import type { Log, LogKind } from "#core/session/handlers/log.ts"
import { validateMessage } from "#core/session/handlers/log.ts"
import type { ScriptBoundary } from "#core/session/script-boundary.ts"

/** Returns `h.log`, whose methods record the script's logs through `scriptBoundary`. */
export const createLog = (logRecorder: LogRecorder, scriptBoundary: ScriptBoundary): Log => {
  const { recordLog } = logRecorder
  const { callOrFailSync } = scriptBoundary

  // Keep `h.log` synchronous, because it runs nothing, and a script shouldn't have to await a log.
  const createLogMethod = (logKind: LogKind) => (message: unknown) => {
    callOrFailSync((): Result => {
      const validMessage = validateMessage(logKind, message)
      if (isErr(validMessage)) return validMessage

      recordLog(logKind, validMessage)
    })
  }

  return { info: createLogMethod("info"), warn: createLogMethod("warn") }
}
