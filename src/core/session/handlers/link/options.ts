import { type } from "arktype"

import type { FileAttributeOptions, OwnerOptions } from "#core/session/handlers/shared/options/attributes.ts"
import { fileAttributeOptionsSchema, ownerOptionsSchema } from "#core/session/handlers/shared/options/attributes.ts"
import type { HandlerOptions, NeedsOptions, StepSudoOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS, stepSudoOptionsSchema } from "#core/session/handlers/shared/options/step.ts"

export interface LinkOptions extends StepSudoOptions, NeedsOptions, OwnerOptions {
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

// Validate the options at runtime too, because a script can get past the types, like with `as` or a spread's extra key.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
export const linkOptionsSchema = type
  .declare<LinkOptions>()
  .type(
    stepSudoOptionsSchema
      .and(needsOptionsSchema)
      .and(ownerOptionsSchema)
      .and({ "force?": "boolean", "targetAttributes?": fileAttributeOptionsSchema.onUndeclaredKey("reject") })
      .onUndeclaredKey("reject"),
  )
  .pipe((options) => ({
    needs: NO_NEEDS,
    force: false,
    targetAttributes: NO_TARGET_ATTRIBUTES,
    ...options,
  }))

/** The options the handler gets, after validation, with their defaults set. */
export type ValidLinkOptions = HandlerOptions<typeof linkOptionsSchema.infer>
