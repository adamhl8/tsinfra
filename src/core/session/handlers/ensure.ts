import { type } from "arktype"
import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { EnvOptions } from "#core/session/handlers/options/command.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/options/step.ts"
import type { WaitOptions } from "#core/session/handlers/options/wait.ts"
import { waitOptionsSchema } from "#core/session/handlers/options/wait.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { runChange } from "#core/session/handlers/shared/change.ts"
import { converge } from "#core/session/handlers/shared/converge.ts"
import type { Check } from "#core/session/handlers/shared/ensure/check.ts"
import { checkSchema } from "#core/session/handlers/shared/ensure/check.ts"
import { compareCheck, getWantKind } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { Fix } from "#core/session/handlers/shared/ensure/fix.ts"
import { fixSchema, toFixDifference } from "#core/session/handlers/shared/ensure/fix.ts"
import { getHostCheckDetails } from "#core/session/handlers/shared/ensure/host-details.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import { tagWant, wantSchema } from "#core/session/handlers/shared/ensure/want.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"

/** `T` ties a check function's return type, and a fix function's difference, to `want`. */
export interface EnsureOptions<T extends WantOf<T>> extends NeedsOptions, EnvOptions {
  /**
   * The answer `check` gives when already right. `true` means a command exits 0, and `false` means it exits non-zero. A
   * string is compared to a command's stdout, with trailing newlines ignored on both sides. A list, an array of
   * strings, is compared to a command's lines in order, so a reorder or a duplicate counts. A set, a `Set` of strings,
   * is compared as a set, and a check function returns a `Set` for it. A record, an object of string keys, is compared
   * to a function's object by key, each value exactly, so a number never matches a string. Its values can be strings,
   * numbers, booleans, `null`, or nested lists, sets, and records.
   */
  want: T
  /**
   * A command, or a function given `read` that returns the value to compare. A record `want` takes only a function. It
   * also runs during `plan`, so it must not change what the script manages.
   */
  check: Check<T>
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
  verify?: boolean | WaitOptions
}

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
// Tag `want` with its kind in the same pipe, so later code switches on it instead of working the kind out again.
// Declare the input side, because a wait's schema sets its own default.
const ensureOptionsSchema = type
  .declare<HandlerOptions<EnsureOptions<Want>>, { side: "in" }>()
  .type(
    needsOptionsSchema.merge({
      want: wantSchema,
      check: checkSchema,
      fix: fixSchema,
      "verify?": type("boolean").or(waitOptionsSchema),
    }),
  )
  // Refuse a command check for a record `want` before it runs, because a command's output has no keys.
  .narrow(({ want, check }, ctx) => {
    const isCommandForRecord = typeof check === "string" && getWantKind(want) === "record"
    if (isCommandForRecord) {
      return ctx.reject({
        relativePath: ["check"],
        expected: "a check function for a record want",
        actual: "a command",
      })
    }
    return true
  })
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

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostCheckDetails(shell, readTools, check),
    compare: (hostCheckDetails) => compareCheck(hostCheckDetails, want),
    fix: async (_hostDetails, comparison) => runChange(ctx, fix, toFixDifference(comparison)),
    verify,
  })

  return withChangeStepResult(ctx, status)
}
