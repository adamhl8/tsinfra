import { type } from "arktype"
import type { Result } from "ts-explicit-errors"
import { err, isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { EnvOptions } from "#core/session/handlers/options/command.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/options/step.ts"
import type { VerifyOptions } from "#core/session/handlers/options/verify.ts"
import { verifyOptionsSchema } from "#core/session/handlers/options/verify.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { runChange } from "#core/session/handlers/shared/change.ts"
import type { VerifyUntil } from "#core/session/handlers/shared/converge.ts"
import { converge, toFailedVerifyMessage } from "#core/session/handlers/shared/converge.ts"
import { compareCheck } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { Fix } from "#core/session/handlers/shared/ensure/fix.ts"
import { fixSchema, toFixDifference } from "#core/session/handlers/shared/ensure/fix.ts"
import { getHostCheckDetails } from "#core/session/handlers/shared/ensure/host-details.ts"
import type { CheckOptions } from "#core/session/handlers/shared/ensure/options.ts"
import { checkOptionsSchema, refuseCommandForRecordWant } from "#core/session/handlers/shared/ensure/options.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import { tagWant } from "#core/session/handlers/shared/ensure/want.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"
import { waitUntil } from "#core/session/handlers/shared/wait.ts"

/** `T` ties a check function's return type, and a fix function's difference, to `want`. */
export interface EnsureOptions<T extends WantOf<T>> extends NeedsOptions, EnvOptions, CheckOptions<T> {
  /**
   * A command, or a function that runs several commands by calling `exec`. A function also gets `want` and what the
   * check found, as its `FixDifference`. It only runs in `apply`.
   */
  fix: Fix<T>
  /**
   * Runs the check again after the fix, and fails the step when it still fails. Defaults to true. A wait runs it again
   * every `interval` until it matches or `timeout` passes, for a change that shows only a moment after the fix. Set it
   * to false only for a fix whose effect nothing in the run can make visible, like one that needs a reboot.
   */
  verify?: boolean | VerifyOptions
}

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
// Tag `want` with its kind in the same pipe, so later code switches on it instead of working the kind out again.
// Declare the input side, because `verify`'s schema sets its own default.
const ensureOptionsSchema = type
  .declare<HandlerOptions<EnsureOptions<Want>>, { side: "in" }>()
  .type(
    needsOptionsSchema
      .merge(checkOptionsSchema)
      .merge({ fix: fixSchema, "verify?": type("boolean").or(verifyOptionsSchema) }),
  )
  .narrow(refuseCommandForRecordWant)
  .pipe((options) => ({ verify: true, needs: NO_NEEDS, ...options, want: tagWant(options.want) }))

/** The options after validation, with their defaults set and `want` tagged with its kind. */
export type ValidEnsureOptions = typeof ensureOptionsSchema.infer

export const handleEnsure = async (
  ctx: HandlerContext<"ensure">,
  options: unknown,
): Promise<Result<ChangeHandlerReturn<"ensure">>> => {
  const { kind, shell, tools } = ctx.step
  const { readTools } = tools
  const { recordOptions } = ctx.step.recorder

  const validOptions = validateInput(options, ensureOptionsSchema, { inputLabel: "options", givenTo: kind })
  if (isErr(validOptions)) return validOptions

  const { want, check, fix, verify, needs } = validOptions
  recordOptions({ verify })

  // Fail when the wait's timeout passes, in its own words, because only the wait knows its timeout.
  const verifyAfterFix: boolean | VerifyUntil =
    typeof verify === "boolean"
      ? verify
      : async (verifyOnce) => {
          const isInSync = await waitUntil(verifyOnce, { ...verify, trigger: undefined })
          if (isErr(isInSync)) return isInSync
          if (!isInSync) return err(toFailedVerifyMessage(verify.timeout), undefined)
          return isInSync
        }

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostCheckDetails(shell, readTools, check),
    compare: (hostCheckDetails) => compareCheck(hostCheckDetails, want),
    fix: async (_hostDetails, comparison) => runChange(ctx, fix, toFixDifference(comparison)),
    verify: verifyAfterFix,
  })

  return withChangeStepResult(ctx, status)
}
