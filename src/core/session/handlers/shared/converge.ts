import { performance } from "node:perf_hooks"

import prettyMilliseconds from "pretty-ms"
import type { Result } from "ts-explicit-errors"
import { err, isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { StepNeeds } from "#core/session/handlers/shared/options/step.ts"
import type { ComparisonValues, ConvergeStepKind, ConvergeStepStatus } from "#core/session/step.ts"
import type { Milliseconds } from "#core/utils.ts"
import { toMilliseconds } from "#core/utils.ts"

/**
 * How the part of the host one step manages compared with what the step wants, and the values it compared. Takes the
 * values' type, so a step's fix gets only its own kinds of values.
 */
export interface Comparison<V extends ComparisonValues = ComparisonValues> {
  inSync: boolean
  values: V
}

/** The parts of `converge` that run commands, which run in the order check, fix, then verify. */
export type ConvergePhase = CheckPhase | "fix"

/** The phases of `converge` that run the check: once before the fix, and again after it. */
export type CheckPhase = "check" | "verify"

/**
 * What a step gives `converge`: how to read the host's state, how to compare it, how to fix it, and whether to compare
 * again after. Each function returns a bare error, because `converge` names the step when it wraps it.
 */
interface ConvergeSpec<HostDetails, V extends ComparisonValues> {
  /** Earlier steps whose change this step's state depends on. */
  needs: StepNeeds
  /** Reads what the step manages on the host. Runs in each check, so its commands are recorded in it. */
  getHostDetails: () => Promise<Result<HostDetails>>
  /** Compares what `getHostDetails` read with what the step wants. A comparison that reads nothing more can be sync. */
  compare: (hostDetails: HostDetails) => Result<Comparison<V>> | Promise<Result<Comparison<V>>>
  /**
   * Gets what the check before the fix read, because a write keeps what it can of what it replaces, and how it
   * compared, so a fix can act on what differs. Undefined for a step a person finishes with no fix first, which runs no
   * fix phase.
   */
  fix: ((hostDetails: HostDetails, comparison: Comparison<V>) => Promise<Result>) | undefined
  /**
   * Whether to compare again after the fix: once for `true`. A `VerifyUntil` also keeps comparing when that first
   * comparison differs.
   */
  verify: boolean | VerifyUntil
}

/**
 * Runs `verifyOnce` as often as the step waits for the check to match, once the first check after the fix differed.
 * Resolves to true once it matched, and fails when the wait ends without a match, because only the wait knows why.
 */
export type VerifyUntil = (verifyOnce: VerifyOnce) => Promise<Result<true>>

/** Runs the check after the fix once, and returns whether it matched. */
export type VerifyOnce = () => Promise<Result<boolean>>

/** What one check read from the host, and how it compared. */
interface CheckResult<HostDetails, V extends ComparisonValues> {
  hostDetails: HostDetails
  comparison: Comparison<V>
}

const FAILED_COMPARE_MESSAGE = "failed to compare the host with what the step wants"
const FAILED_VERIFY_MESSAGE = "verification failed"

/**
 * Returns the message for a step whose verify phase ended without a match, after the timeout that ended it when there
 * was one, like `verification failed after the 5m timeout`.
 */
export const toFailedVerifyMessage = (timeout?: Milliseconds): string =>
  timeout === undefined
    ? FAILED_VERIFY_MESSAGE
    : `${FAILED_VERIFY_MESSAGE} after the ${prettyMilliseconds(timeout)} timeout`

/**
 * Compares the host's state with what the step wants, then in `apply` runs the fix when it differs, and compares again.
 * Records what it does as it goes. Opens the step's change right before the fix, or before `verify` for a step with no
 * fix, so the change is saved even when the connection drops right after the fix succeeds.
 */
export const converge = async <HostDetails, V extends ComparisonValues>(
  ctx: HandlerContext<ConvergeStepKind>,
  spec: ConvergeSpec<HostDetails, V>,
): Promise<Result<ConvergeStepStatus>> => {
  const { mode } = ctx.cli
  const { savedStateManager, stepHistory } = ctx.host
  const { name: stepName, recorder } = ctx.step
  const { changedNames } = stepHistory
  const { startCheck, startFix, recordComparison, recordWaitingOn, recordVerifyDuration } = recorder
  const { needs, getHostDetails, compare, fix, verify } = spec

  const runCheck = async (phase: CheckPhase): Promise<Result<CheckResult<HostDetails, V>>> => {
    startCheck(phase)
    const hostDetails = await getHostDetails()
    if (isErr(hostDetails)) return hostDetails

    const comparison = await compare(hostDetails)
    if (isErr(comparison)) return comparison

    recordComparison(comparison)
    return { hostDetails, comparison }
  }

  // Skip reading the state in `plan` when a needed step would change, because the read would miss that change.
  // Wait only on needed steps that changed in this pass.
  const pendingNeeds = needs.filter(({ name }) => changedNames.has(name)).map(({ name }) => name)
  if (mode === "plan" && pendingNeeds.length > 0) {
    recordWaitingOn(pendingNeeds)
    return "waiting"
  }

  const checkResult = await runCheck("check")
  if (isErr(checkResult)) return err(FAILED_COMPARE_MESSAGE, checkResult)
  if (checkResult.comparison.inSync) return "unchanged"
  if (mode === "plan") return "changed"

  const openChangeResult = await savedStateManager.openChange(stepName)
  if (isErr(openChangeResult)) return openChangeResult

  const hasFix = fix !== undefined
  if (hasFix) {
    startFix()
    const fixResult = await fix(checkResult.hostDetails, checkResult.comparison)
    if (isErr(fixResult)) return err("failed to run the fix", fixResult)
  }
  if (verify === false) return "changed"

  let verifyCount = 0
  const verifyOnce: VerifyOnce = async () => {
    verifyCount += 1
    const verifyResult = await runCheck("verify")
    if (isErr(verifyResult)) return err(FAILED_COMPARE_MESSAGE, verifyResult)
    return verifyResult.comparison.inSync
  }

  const keepVerifying = async (verifyUntil: VerifyUntil): Promise<Result<boolean>> => {
    // Time the verify phase from its first check, so the time covers every attempt and the whole wait.
    // Keep time with `performance.now()`, because a change to the system clock can't move it.
    const verifyStart = performance.now()
    // Check once before waiting, so a fix that's enough never waits, and records no time.
    // Start waiting at once for a step with no fix, because nothing ran since the check, and it differed.
    if (hasFix) {
      const isInSyncAfterFix = await verifyOnce()
      if (isErr(isInSyncAfterFix)) return isInSyncAfterFix
      if (isInSyncAfterFix) return isInSyncAfterFix
    }

    // Record the time whether or not the wait matched, because a failure shows it too.
    // Record none for a wait that ended before its first check, like one with no terminal, because it has no attempts.
    const isInSync = await verifyUntil(verifyOnce)
    if (verifyCount > 0) recordVerifyDuration(toMilliseconds(performance.now() - verifyStart))
    return isInSync
  }

  // Fail the step when the one check after the fix didn't match, because it didn't converge.
  // A `VerifyUntil` fails on its own when it ends without a match.
  const isInSync = verify === true ? await verifyOnce() : await keepVerifying(verify)
  if (isErr(isInSync)) return isInSync
  if (!isInSync) return err(toFailedVerifyMessage(), undefined)

  return "changed"
}
