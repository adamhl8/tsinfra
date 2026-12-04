import { performance } from "node:perf_hooks"

import { sleep } from "bun"
import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { ValidWaitOptions } from "#core/session/handlers/options/wait.ts"

/**
 * Runs `attempt` every `interval` until it returns true or `timeout` passes, and returns whether it did. Stops at the
 * first error. Never sleeps past the deadline, and makes one last attempt there.
 */
export const waitUntil = async (
  attempt: () => Promise<Result<boolean>>,
  options: ValidWaitOptions,
): Promise<Result<boolean>> => {
  const { timeout, interval } = options
  // Keep time with `performance.now()`, because a change to the system clock can't move it.
  const deadline = performance.now() + timeout

  // oxlint-disable-next-line typescript/no-unnecessary-condition - the loop ends by returning, at a match, an error, or the deadline
  while (true) {
    // oxlint-disable-next-line no-await-in-loop - each attempt checks again after the one before it
    const isDone = await attempt()
    if (isErr(isDone) || isDone) return isDone

    const remainingMs = deadline - performance.now()
    if (remainingMs <= 0) return false
    // oxlint-disable-next-line no-await-in-loop - the wait between attempts is the point of the loop
    await sleep(Math.min(interval, remainingMs))
  }
}
