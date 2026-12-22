import { type } from "arktype"

import type { Fix } from "#core/session/handlers/shared/ensure/fix.ts"
import { fixSchema } from "#core/session/handlers/shared/ensure/fix.ts"
import type { CheckOptions } from "#core/session/handlers/shared/ensure/options.ts"
import { checkOptionsSchema } from "#core/session/handlers/shared/ensure/options.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import { tagWant } from "#core/session/handlers/shared/ensure/want.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/shared/options/step.ts"
import type { AutoVerifyOptions } from "#core/session/handlers/shared/options/verify.ts"
import { autoVerifySchema } from "#core/session/handlers/shared/options/verify.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"
import { envOptionsSchema } from "#core/shared/env-options.ts"

/** `T` ties a check function's return type, and a fix function's difference, to `want`. */
export interface ManualOptions<T extends WantOf<T>> extends EnvOptions, NeedsOptions, CheckOptions<T> {
  /**
   * What tsinfra does first, which may be enough on its own: a command, or a function that runs several commands by
   * calling `exec`. A function also gets `want` and what the check found, as its `FixDifference`. It only runs in
   * `apply`.
   */
  fix?: Fix<T>
  /** What a person does when the check still differs, which the step prompts them to do. */
  prompt: string
  /**
   * Also runs the check every `interval` while the step waits for the person, not only when they press Enter. `true`
   * verifies with the defaults. Defaults to false.
   */
  autoVerify?: boolean | AutoVerifyOptions
}

// Validate the options at runtime too, because a script can get past the types, like with `as` or a spread's extra key.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
// Tag `want` with its kind in the same pipe, so later code switches on it instead of working the kind out again.
// Declare the input side, because `autoVerify`'s schema sets its own default.
export const manualOptionsSchema = type
  .declare<ManualOptions<Want>, { side: "in" }>()
  .type(
    envOptionsSchema
      .and(needsOptionsSchema)
      .and(checkOptionsSchema)
      .and({
        "fix?": fixSchema,
        prompt: nonEmptyStringSchema,
        "autoVerify?": autoVerifySchema,
      })
      .onUndeclaredKey("reject"),
  )
  .pipe((options) => ({
    needs: NO_NEEDS,
    autoVerify: false as const,
    ...options,
    want: tagWant(options.want),
  }))

/** The options the handler gets, after validation, with their defaults set and `want` tagged with its kind. */
export type ValidManualOptions = HandlerOptions<typeof manualOptionsSchema.infer>
