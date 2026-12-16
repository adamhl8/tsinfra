import { type } from "arktype"

import type { FileAttributeOptions } from "#core/session/handlers/shared/options/attributes.ts"
import { fileAttributeOptionsSchema } from "#core/session/handlers/shared/options/attributes.ts"
import type { SudoOptions } from "#core/session/handlers/shared/options/command.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/shared/options/step.ts"

export interface DirOptions extends FileAttributeOptions, SudoOptions, NeedsOptions {}

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
export const dirOptionsSchema = type
  .declare<HandlerOptions<DirOptions>>()
  .type(fileAttributeOptionsSchema.merge(needsOptionsSchema))
  .pipe((options) => ({ needs: NO_NEEDS, ...options }))

/** The options after validation, with their defaults set. */
export type ValidDirOptions = typeof dirOptionsSchema.infer
