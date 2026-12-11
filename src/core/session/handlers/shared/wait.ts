import { performance } from "node:perf_hooks"
import timers from "node:timers/promises"

import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { Milliseconds } from "#core/utils.ts"

/** How long `waitUntil` keeps trying, and what starts each try. */
type WaitUntilOptions = TriggeredWait | TimedWait

/** A wait a person can start and end, like with Enter and Ctrl-D, so it needs no timing of its own. */
interface TriggeredWait extends WaitTiming {
  /** Also tries again when this resolves, like at Enter. An error ends the wait with it. */
  trigger: Trigger
}

/** A wait nothing outside it can start or end, so it needs both an interval and a timeout. */
interface TimedWait {
  timeout: Milliseconds
  interval: Milliseconds
  trigger: undefined
}

/** How long a wait keeps trying, and how long it waits between tries. */
export interface WaitTiming {
  /** Gives up after this long. Undefined to keep trying until a try matches or fails. */
  timeout: Milliseconds | undefined
  /** Tries again after this long. Undefined to try again only at a trigger, like Enter. */
  interval: Milliseconds | undefined
}

/** What starts the next try before the interval is up, like Enter. */
type Trigger = () => Promise<Result>

/** Waits `sleepMs`, or until `trigger` resolves, whichever comes first. Waits on `trigger` alone for `Infinity`. */
const waitForNextTry = async (sleepMs: number, trigger: Trigger | undefined): Promise<Result> => {
  const sleepController = new AbortController()
  const waits: Promise<Result>[] = []
  if (sleepMs !== Infinity) waits.push(timers.setTimeout(sleepMs, undefined, { signal: sleepController.signal }))
  if (trigger !== undefined) waits.push(trigger())

  // Cancel the sleep when `trigger` wins, so its timer doesn't keep the process running.
  try {
    return await Promise.race(waits)
  } finally {
    sleepController.abort()
  }
}

/**
 * Waits, then runs `tryOnce`, until a try returns true, a try or a wait fails, or `timeout` passes. Returns whether a
 * try matched. Its caller makes the first try, so this runs only once that one has differed.
 */
export const waitUntil = async (
  tryOnce: () => Promise<Result<boolean>>,
  options: WaitUntilOptions,
): Promise<Result<boolean>> => {
  const { timeout, interval, trigger } = options
  // Keep time with `performance.now()`, because a change to the system clock can't move it.
  const deadline = timeout === undefined ? Infinity : performance.now() + timeout

  // oxlint-disable-next-line typescript/no-unnecessary-condition - the loop ends by returning, at a match, an error, or the deadline
  while (true) {
    const remainingMs = deadline - performance.now()
    if (remainingMs <= 0) return false

    // Never sleep past the deadline, so the last try is right at it.
    const sleepMs = Math.min(interval ?? Infinity, remainingMs)
    // oxlint-disable-next-line no-await-in-loop - the wait between tries is the point of the loop
    const waitResult = await waitForNextTry(sleepMs, trigger)
    if (isErr(waitResult)) return waitResult

    // oxlint-disable-next-line no-await-in-loop - each try checks again after the one before it
    const isDone = await tryOnce()
    if (isErr(isDone)) return isDone
    if (isDone) return isDone
  }
}
