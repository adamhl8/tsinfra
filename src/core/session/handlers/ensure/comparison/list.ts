import { type } from "arktype"
import { isDeepEqual } from "remeda"

import type { Comparison } from "#core/session/handlers/shared/converge.ts"
import { splitNonEmptyLines } from "#utils.ts"

type ListItems = string[]

/** A list `want`, which a command's lines or a function's array must match in order. */
export const listWantSchema = type.declare<ListItems>().type("string[]")

/** A list `want` as a script passes it, readonly so a constant or `as const` works, which the schema can't express. */
export type ListWant = Readonly<ListItems>

/** What a list's fix gets. It gets no `missing` or `extra`, because they can't describe a reorder. */
export interface ListDifference {
  /** The list the check gave, with a command's blank lines left out. */
  got: ListItems
  /** The list the step wants. A fix writes it whole. */
  want: ListItems
}

/** A list the check gave and the one it wanted. */
export interface ListComparisonValues {
  kind: "list"
  got: ListItems
  want: ListItems
}

/** Reads a command's stdout as a list of items, one per line, leaving out the blank lines. */
export const toListItems = (stdout: string): string[] => splitNonEmptyLines(stdout)

/** Compares two lists in order, so they match only with the same items in the same order, duplicates included. */
export const compareLists = (gotItems: ListWant, wantItems: ListWant): Comparison<ListComparisonValues> => {
  const values: ListComparisonValues = { kind: "list", got: [...gotItems], want: [...wantItems] }
  return { inSync: isDeepEqual(gotItems, wantItems), values }
}
