import { type } from "arktype"

import type { Fix } from "#core/session/handlers/shared/ensure/fix.ts"
import { fixSchema } from "#core/session/handlers/shared/ensure/fix.ts"
import type { CheckOptions } from "#core/session/handlers/shared/ensure/options.ts"
import { checkOptionsSchema } from "#core/session/handlers/shared/ensure/options.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import { tagWant } from "#core/session/handlers/shared/ensure/want.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/shared/options/step.ts"
import type { VerifyOptions } from "#core/session/handlers/shared/options/verify.ts"
import { verifyOptionsSchema } from "#core/session/handlers/shared/options/verify.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"
import { envOptionsSchema } from "#core/shared/env-options.ts"

/** `T` ties a check function's return type, and a fix function's difference, to `want`. */
export interface EnsureOptions<T extends WantOf<T>> extends EnvOptions, NeedsOptions, CheckOptions<T> {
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

// Validate the options at runtime too, because a script can get past the types, like with `as` or a spread's extra key.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
// Tag `want` with its kind in the same pipe, so later code switches on it instead of working the kind out again.
// Declare the input side, because `verify`'s schema sets its own default.
export const ensureOptionsSchema = type
  .declare<EnsureOptions<Want>, { side: "in" }>()
  .type(
    envOptionsSchema
      .and(needsOptionsSchema)
      .and(checkOptionsSchema)
      .and({ fix: fixSchema, "verify?": type("boolean").or(verifyOptionsSchema) })
      .onUndeclaredKey("reject"),
  )
  .pipe((options) => ({
    needs: NO_NEEDS,
    verify: true,
    ...options,
    want: tagWant(options.want),
  }))

/** The options the handler gets, after validation, with their defaults set and `want` tagged with its kind. */
export type ValidEnsureOptions = HandlerOptions<typeof ensureOptionsSchema.infer>
