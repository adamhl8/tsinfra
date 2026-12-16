import { type } from "arktype"

import type { FileAttributeOptions } from "#core/session/handlers/shared/options/attributes.ts"
import { fileAttributeOptionsSchema } from "#core/session/handlers/shared/options/attributes.ts"
import type { SudoOptions } from "#core/session/handlers/shared/options/command.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/shared/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/shared/options/step.ts"

export interface FileOptions extends FileAttributeOptions, SudoOptions, NeedsOptions {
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

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
export const fileOptionsSchema = type
  .declare<HandlerOptions<FileOptions>>()
  .type(
    fileAttributeOptionsSchema.merge(needsOptionsSchema).merge({
      "secret?": "boolean",
      "overwrite?": "boolean",
      "validate?": type("Function").as<ValidateFunction>(),
    }),
  )
  .pipe((options) => ({ secret: false, overwrite: true, needs: NO_NEEDS, ...options }))

/** The options after validation, with their defaults set. */
export type ValidFileOptions = typeof fileOptionsSchema.infer
