import { type } from "arktype"

import type { FileAttributeOptions } from "#core/session/handlers/shared/options/attributes.ts"
import { fileAttributeOptionsSchema } from "#core/session/handlers/shared/options/attributes.ts"
import type { HandlerOptions, NeedsOptions, StepSudoOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS, stepSudoOptionsSchema } from "#core/session/handlers/shared/options/step.ts"

export interface FileOptions extends StepSudoOptions, NeedsOptions, FileAttributeOptions {
  /** Never fetches or shows the old content, because it may hold a secret. */
  secret?: boolean
  /**
   * Writes the file only when it's missing. `false` leaves an existing file alone, its mode and owner included, because
   * an app that rewrites its own file sets those too.
   */
  overwrite?: boolean
  /**
   * Checks the new content before it replaces the file, with a command run against the temp file, like `sshd -t -f`. A
   * non-zero exit fails the step and leaves the old file as it was. It runs only in `apply`, as the write does.
   */
  validate?: ValidateFunction
}

/** Returns a command that checks the new content, given the temp file's path already quoted for the shell. */
export type ValidateFunction = (tempPath: string) => string

// Validate the options at runtime too, because a script can get past the types, like with `as` or a spread's extra key.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
export const fileOptionsSchema = type
  .declare<FileOptions>()
  .type(
    stepSudoOptionsSchema
      .and(needsOptionsSchema)
      .and(fileAttributeOptionsSchema)
      .and({
        "secret?": "boolean",
        "overwrite?": "boolean",
        "validate?": type("Function").as<ValidateFunction>(),
      })
      .onUndeclaredKey("reject"),
  )
  .pipe((options) => ({ needs: NO_NEEDS, secret: false, overwrite: true, ...options }))

/** The options the handler gets, after validation, with their defaults set. */
export type ValidFileOptions = HandlerOptions<typeof fileOptionsSchema.infer>
