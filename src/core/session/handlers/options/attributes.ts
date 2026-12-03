import { type } from "arktype"

import type { FileMode } from "#core/session/handlers/shared/filesystem/attributes/mode.ts"
import { OCTAL_MODE_PATTERN, SYMBOLIC_MODE_PATTERN } from "#core/session/handlers/shared/filesystem/attributes/mode.ts"

export type FileOwner = string | number
const fileOwnerSchema = type.declare<FileOwner>().type("string | number")

/** Who should own what a step writes. Something already there keeps its own value of any left out. */
export interface OwnerOptions {
  /** The user that owns it: a name is compared with its name, and a number with its uid. */
  user?: FileOwner
  /** The group that owns it: a name is compared with its name, and a number with its gid. */
  group?: FileOwner
}

/** The owner options every step that writes something takes, for its options schema to merge. */
export const ownerOptionsSchema = type
  .declare<OwnerOptions>()
  .type({ "user?": fileOwnerSchema, "group?": fileOwnerSchema })

/** What a file step manages besides its content. An existing file keeps its own value of any left out. */
export interface FileAttributeOptions extends OwnerOptions {
  /**
   * The file's mode, in octal like `"644"`, symbolic like `"rw-r--r--"`, or a constant like `PUBLIC_FILE_MODE`. An
   * existing file keeps its own when this is left out.
   */
  mode?: FileMode
}

const fileModeSchema = type(OCTAL_MODE_PATTERN).or(type(SYMBOLIC_MODE_PATTERN))

export const fileAttributeOptionsSchema = type
  .declare<FileAttributeOptions>()
  .type(ownerOptionsSchema.merge({ "mode?": fileModeSchema }))
