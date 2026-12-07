import type { Type } from "arktype"
import { type } from "arktype"

import { getWantKind } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { BooleanWant } from "#core/session/handlers/shared/ensure/comparison/boolean.ts"
import { booleanWantSchema } from "#core/session/handlers/shared/ensure/comparison/boolean.ts"
import type { ListWant } from "#core/session/handlers/shared/ensure/comparison/list.ts"
import { listWantSchema } from "#core/session/handlers/shared/ensure/comparison/list.ts"
import type { RecordWant, RecordWantOf } from "#core/session/handlers/shared/ensure/comparison/record.ts"
import { recordWantSchema } from "#core/session/handlers/shared/ensure/comparison/record.ts"
import type { SetWant } from "#core/session/handlers/shared/ensure/comparison/set.ts"
import { setWantSchema } from "#core/session/handlers/shared/ensure/comparison/set.ts"
import type { StringWant } from "#core/session/handlers/shared/ensure/comparison/string.ts"
import { stringWantSchema } from "#core/session/handlers/shared/ensure/comparison/string.ts"

type BaseWant = BooleanWant | StringWant | ListWant | SetWant

/**
 * What a step wants: an exit status as a boolean, a string to match, a list of strings to match in order, a set of
 * strings to match as a set, or a record of string keys and strings, numbers, booleans, `null`, or nested lists, sets,
 * and records, to match by key.
 */
// Name the kinds rather than `BaseWant`, so a hover shows them.
export type Want = BooleanWant | StringWant | ListWant | SetWant | RecordWant

/**
 * What `T` must be to be a `want`, so a step's options take `T extends WantOf<T>`. It checks a record by its own keys
 * (see `RecordWantOf`), so a type an interface declares works too.
 */
// Intersect with `object`, because a mapped type over a primitive is the primitive itself.
export type WantOf<T> = BooleanWant | StringWant | ListWant | SetWant | (RecordWantOf<T> & object)

/** Whether `T` is only a record `want`, because it's an object and no part of it is another kind. */
export type IsRecordWant<T> = [T] extends [object] ? ([Extract<T, BaseWant>] extends [never] ? true : false) : false

/** A `want` with its kind, which validating it decides once, so later code can switch on `kind`. */
export type TaggedWant =
  | { kind: "boolean"; want: BooleanWant }
  | { kind: "string"; want: StringWant }
  | { kind: "list"; want: ListWant }
  | { kind: "set"; want: SetWant }
  | { kind: "record"; want: RecordWant }

/** A kind of `want`, which decides how it's compared. */
export type WantKind = TaggedWant["kind"]

// Name the JS types, because ArkType's own message calls the array and the object both "an object".
const WANT_TYPES =
  "a boolean, a string, an array of strings, a Set of strings, or an object (of strings, numbers, booleans, null, arrays, Sets, or nested objects)"

const WANT_SCHEMAS = {
  boolean: booleanWantSchema,
  string: stringWantSchema,
  list: listWantSchema,
  set: setWantSchema,
  record: recordWantSchema,
} satisfies Record<WantKind, Type>

// Validate an object with its kind's schema in a pipe, because in a union ArkType reports a bad item against each kind.
// ArkType adds the errors the pipe returns at the pipe's path.
const objectWantSchema = type("object").pipe((want, ctx) => {
  const wantKind = getWantKind(want)
  if (!wantKind) return ctx.error(WANT_TYPES)
  return WANT_SCHEMAS[wantKind](want)
})

export const wantSchema = booleanWantSchema.or(stringWantSchema).or(objectWantSchema).describe(WANT_TYPES).as<Want>()

/** Tags a validated `want` with its kind. */
export const tagWant = (want: Want): TaggedWant =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion - validation used `getWantKind` too, so the kind matches `want`
  ({ kind: getWantKind(want), want }) as TaggedWant
