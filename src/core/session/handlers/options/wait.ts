import { type } from "arktype"

import { toMilliseconds } from "#core/utils.ts"

/** How long a step keeps checking for a change to take effect. */
export interface WaitOptions {
  /** Keeps checking for this many milliseconds. Required, because nothing else ends a wait no one is watching. */
  timeout: number
  /** Waits this many milliseconds between checks. Defaults to 2 seconds. */
  interval?: number
}

const DEFAULT_INTERVAL_MS = 2000

// Set the default in a pipe, because ArkType only allows a default on a required key.
// Mark both as `Milliseconds` in the same pipe, so the report formats them as durations.
export const waitOptionsSchema = type
  .declare<WaitOptions>()
  .type({ timeout: "number.integer > 0", "interval?": "number.integer > 0" })
  .pipe(({ timeout, interval = DEFAULT_INTERVAL_MS }) => ({
    timeout: toMilliseconds(timeout),
    interval: toMilliseconds(interval),
  }))

/** A wait after validation, with its default set. */
export type ValidWaitOptions = typeof waitOptionsSchema.infer
