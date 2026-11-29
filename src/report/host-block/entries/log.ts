import type { LogKind } from "#core/session/handlers/log.ts"
import type { Verbosity } from "#report/verbosity.ts"

/**
 * The level each kind of log shows from, a host log or a step log: a warning from 0, like a step's warning, and an info
 * from 1, with the steps that were already right.
 */
export const LOG_KIND_LEVELS: Record<LogKind, Verbosity> = {
  info: 1,
  warn: 0,
}
