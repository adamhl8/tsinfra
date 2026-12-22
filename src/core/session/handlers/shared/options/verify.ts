import { type } from "arktype"

import type { Milliseconds } from "#core/utils.ts"
import { toMilliseconds } from "#core/utils.ts"

/** How long `verify` keeps running the check after the fix, for a change that takes effect a moment later. */
export interface VerifyOptions {
  /** Keeps checking for this many milliseconds. Required, because nothing else ends a wait no one is watching. */
  timeout: number
  /** Waits this many milliseconds between checks. Defaults to 2 seconds. */
  interval?: number
}

const DEFAULT_INTERVAL_MS = 2000

// Set the default in a pipe, because ArkType only allows a default on a required key.
// Mark both as `Milliseconds` in the same pipe, so the report formats them as durations.
export const verifyOptionsSchema = type
  .declare<VerifyOptions>()
  .type({ timeout: "number.integer > 0", "interval?": "number.integer > 0" })
  .onUndeclaredKey("reject")
  .pipe(({ timeout, interval = DEFAULT_INTERVAL_MS }) => ({
    timeout: toMilliseconds(timeout),
    interval: toMilliseconds(interval),
  }))

/** How a step that prompts a person to do its work also verifies on its own while it waits for them. */
export interface AutoVerifyOptions {
  /**
   * Fails the step after this many milliseconds. Unset by default, because someone at the terminal ends the wait when
   * the work isn't coming.
   */
  timeout?: number
  /** Waits this many milliseconds between checks. Defaults to 2 seconds. */
  interval?: number
}

/** `autoVerify`'s options after validation, with the interval's default set. */
interface ValidAutoVerifyOptions {
  timeout?: Milliseconds
  interval: Milliseconds
}

// Set the default in a pipe, because ArkType only allows a default on a required key.
// Leave `timeout` out when it's unset, so the record holds only what the script set.
const autoVerifyOptionsSchema = type
  .declare<AutoVerifyOptions>()
  .type({ "timeout?": "number.integer > 0", "interval?": "number.integer > 0" })
  .onUndeclaredKey("reject")
  .pipe(({ timeout, interval = DEFAULT_INTERVAL_MS }): ValidAutoVerifyOptions =>
    timeout === undefined
      ? { interval: toMilliseconds(interval) }
      : { timeout: toMilliseconds(timeout), interval: toMilliseconds(interval) },
  )

// Turn `true` into the default options, so the interval's default is set in one place.
// Pipe only the `true` branch, because a pipe on `boolean` or on the whole union makes a bad object's error name both.
export const autoVerifySchema = type("true")
  .pipe((): ValidAutoVerifyOptions => ({ interval: toMilliseconds(DEFAULT_INTERVAL_MS) }))
  .or("false")
  .or(autoVerifyOptionsSchema)
