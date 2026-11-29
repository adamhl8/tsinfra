import type { LogKind } from "#core/session/handlers/log.ts"

/** The word each kind of log is labeled with, a host log or a step log. */
export const LOG_KIND_WORDS: Record<LogKind, string> = {
  info: "info",
  warn: "warning",
}
