import { type } from "arktype"

import type { Fix } from "#core/session/handlers/shared/ensure/fix.ts"
import { fixSchema } from "#core/session/handlers/shared/ensure/fix.ts"
import type { CheckOptions } from "#core/session/handlers/shared/ensure/options.ts"
import { checkOptionsSchema, refuseCommandForRecordWant } from "#core/session/handlers/shared/ensure/options.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import { tagWant } from "#core/session/handlers/shared/ensure/want.ts"
import type { EnvOptions } from "#core/session/handlers/shared/options/command.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/shared/options/step.ts"
import type { AutoVerifyOptions } from "#core/session/handlers/shared/options/verify.ts"
import { autoVerifySchema } from "#core/session/handlers/shared/options/verify.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"

/** `T` ties a check function's return type, and a fix function's difference, to `want`. */
export interface ManualOptions<T extends WantOf<T>> extends NeedsOptions, EnvOptions, CheckOptions<T> {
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

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
// Tag `want` with its kind in the same pipe, so later code switches on it instead of working the kind out again.
// Declare the input side, because `autoVerify`'s schema sets its own default.
export const manualOptionsSchema = type
  .declare<HandlerOptions<ManualOptions<Want>>, { side: "in" }>()
  .type(
    needsOptionsSchema.merge(checkOptionsSchema).merge({
      "fix?": fixSchema,
      prompt: nonEmptyStringSchema,
      "autoVerify?": autoVerifySchema,
    }),
  )
  .narrow(refuseCommandForRecordWant)
  .pipe((options) => ({ autoVerify: false as const, needs: NO_NEEDS, ...options, want: tagWant(options.want) }))

/** The options after validation, with their defaults set and `want` tagged with its kind. */
export type ValidManualOptions = typeof manualOptionsSchema.infer
