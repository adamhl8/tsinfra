import type { MessageKind } from "#core/session/handlers/log.ts"

/** A message the script logged with `h.log`, which a host message and a step message both are. */
export interface MessageRecord {
  messageKind: MessageKind
  text: string
}
