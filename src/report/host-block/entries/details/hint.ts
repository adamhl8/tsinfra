import type { FailureHint } from "#core/recorder/failure-hints.ts"
import type { Detail } from "#report/host-block.ts"

/** Returns a failure's hints, which show last under its error. */
export const toHintDetails = (hints: FailureHint[]): Detail[] => hints.map((hint) => ({ kind: "hint", hint, from: 0 }))
