import type { LogKind } from "#core/session/handlers/log.ts"

/** A log the script logged with `h.log`, which a host log and a step log both are. */
export interface LogRecord {
  logKind: LogKind
  text: string
}
