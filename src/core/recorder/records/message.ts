import type { MessageKind } from "#core/session/handlers/log.ts"
import type { ConvergePhase } from "#core/session/handlers/shared/converge.ts"

/** A host message: one the script logged outside a step, which the report shows between the steps around it. */
export interface HostMessageRecord extends BaseMessageRecord {
  kind: "hostMessage"
}

/** A step message: one a step's function logged, an entry of its step, which places it among the step's commands. */
export interface StepMessageRecord extends BaseMessageRecord {
  kind: "stepMessage"
  /** The part of `converge` that was running. Unset for a step that doesn't converge. */
  phase: ConvergePhase | undefined
}

/** A message the script logged with `h.log`: a host message or a step message. */
interface BaseMessageRecord {
  messageKind: MessageKind
  text: string
}
