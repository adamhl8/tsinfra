import { type } from "arktype"

import type { FileAttributeOptions } from "#core/session/handlers/shared/options/attributes.ts"
import { fileAttributeOptionsSchema } from "#core/session/handlers/shared/options/attributes.ts"
import type { HandlerOptions, NeedsOptions, StepSudoOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS, stepSudoOptionsSchema } from "#core/session/handlers/shared/options/step.ts"

export interface DirOptions extends StepSudoOptions, NeedsOptions, FileAttributeOptions {}

// Validate the options at runtime too, because a script can get past the types, like with `as` or a spread's extra key.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
export const dirOptionsSchema = type
  .declare<DirOptions>()
  .type(stepSudoOptionsSchema.and(needsOptionsSchema).and(fileAttributeOptionsSchema).onUndeclaredKey("reject"))
  .pipe((options) => ({ needs: NO_NEEDS, ...options }))

/** The options the handler gets, after validation, with their defaults set. */
export type ValidDirOptions = HandlerOptions<typeof dirOptionsSchema.infer>
