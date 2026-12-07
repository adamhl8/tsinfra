import type { Traversal } from "arktype"
import { type } from "arktype"

import type { Check } from "#core/session/handlers/shared/ensure/check.ts"
import { checkSchema } from "#core/session/handlers/shared/ensure/check.ts"
import { getWantKind } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import { wantSchema } from "#core/session/handlers/shared/ensure/want.ts"

/** The `want` and `check` options every ensure takes. `T` ties a check function's return type to `want`. */
export interface CheckOptions<T extends WantOf<T>> {
  /**
   * The answer `check` gives when already right. `true` means a command exits 0, and `false` means it exits non-zero. A
   * string is compared to a command's stdout, with trailing newlines ignored on both sides. A list, an array of
   * strings, is compared to a command's lines in order, so a reorder or a duplicate counts. A set, a `Set` of strings,
   * is compared as a set, and a check function returns a `Set` for it. A record, an object of string keys, is compared
   * to a function's object by key, each value exactly, so a number never matches a string. Its values can be strings,
   * numbers, booleans, `null`, or nested lists, sets, and records.
   */
  want: T
  /**
   * A command, or a function given `read` that returns the value to compare. A record `want` takes only a function. It
   * also runs during `plan`, so it must not change what the script manages.
   */
  check: Check<T>
}

export const checkOptionsSchema = type.declare<CheckOptions<Want>>().type({ want: wantSchema, check: checkSchema })

/**
 * Refuses a command check for a record `want` before it runs, because a command's output has no keys. A schema with a
 * narrow can't be merged, so each step's schema narrows with this after merging `checkOptionsSchema`.
 */
export const refuseCommandForRecordWant = (options: CheckOptions<Want>, ctx: Traversal): boolean => {
  const { want, check } = options
  const isCommandForRecord = typeof check === "string" && getWantKind(want) === "record"
  if (!isCommandForRecord) return true

  return ctx.reject({ relativePath: ["check"], expected: "a check function for a record want", actual: "a command" })
}
