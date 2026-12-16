import { type } from "arktype"

import type { FileAttributeOptions, OwnerOptions } from "#core/session/handlers/shared/options/attributes.ts"
import { fileAttributeOptionsSchema, ownerOptionsSchema } from "#core/session/handlers/shared/options/attributes.ts"
import type { SudoOptions } from "#core/session/handlers/shared/options/command.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/shared/options/step.ts"

export interface LinkOptions extends OwnerOptions, SudoOptions, NeedsOptions {
  /** Replaces a regular file or an empty directory at the path. A directory with files in it is an error. */
  force?: boolean
  /**
   * The mode and owner of the file the link points to, following any links in between. `user` and `group` stay the
   * link's own. A missing target is skipped, and the target keeps its own value of any left out.
   */
  targetAttributes?: FileAttributeOptions
}

// Default to no attributes, which leaves the target alone.
const NO_TARGET_ATTRIBUTES: FileAttributeOptions = {}

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
export const linkOptionsSchema = type
  .declare<HandlerOptions<LinkOptions>>()
  .type(
    ownerOptionsSchema
      .merge(needsOptionsSchema)
      .merge({ "force?": "boolean", "targetAttributes?": fileAttributeOptionsSchema }),
  )
  .pipe((options) => ({ force: false, targetAttributes: NO_TARGET_ATTRIBUTES, needs: NO_NEEDS, ...options }))

/** The options after validation, with their defaults set. */
export type ValidLinkOptions = typeof linkOptionsSchema.infer
