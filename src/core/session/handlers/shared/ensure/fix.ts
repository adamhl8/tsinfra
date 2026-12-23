import { type } from "arktype"
import type { Result } from "ts-explicit-errors"
import { attempt, isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { EnsureComparison } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { BooleanDifference } from "#core/session/handlers/shared/ensure/comparison/boolean.ts"
import type { ListDifference, ListWant } from "#core/session/handlers/shared/ensure/comparison/list.ts"
import type { RecordDifference } from "#core/session/handlers/shared/ensure/comparison/record/difference.ts"
import type { SetDifference, SetWant } from "#core/session/handlers/shared/ensure/comparison/set.ts"
import type { StringDifference, StringWant } from "#core/session/handlers/shared/ensure/comparison/string.ts"
import type { IsRecordWant, Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import type { ChangeTools } from "#core/session/handlers/tools.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"

/** A step's fix: a command, or a function that runs several commands by calling `exec`. */
export type Fix<T extends WantOf<T>> = string | FixFunction<T>

/** A `Fix` as a function: it gets `ChangeTools`, then its `FixDifference`, and runs its commands by calling `exec`. */
export type FixFunction<T extends WantOf<T>> = (tools: ChangeTools, difference: FixDifference<T>) => Promise<void>

// Type the function as a `FixFunction`, because only "is a function" can be validated at runtime.
export const fixSchema = type
  .declare<Fix<Want>>()
  .type(nonEmptyStringSchema.or(type("Function").as<FixFunction<Want>>()))

/**
 * What a fix function gets after its tools: its kind's difference, with `want` and what the check found, so a fix never
 * compares anything itself. A set's and a record's difference take `want`'s type. A `want` that may be any kind gets
 * the union of them. Checks `[T]` so it doesn't split a union `T`.
 */
export type FixDifference<T extends WantOf<T>> = [T] extends [boolean]
  ? BooleanDifference
  : [T] extends [StringWant]
    ? StringDifference
    : [T] extends [ListWant]
      ? ListDifference
      : [T] extends [SetWant]
        ? SetDifference<T>
        : IsRecordWant<T> extends true
          ? RecordDifference<T>
          : BooleanDifference | StringDifference | ListDifference | SetDifference | RecordDifference

/** Returns what a fix function gets from how the check compared: its kind's difference, which the comparison recorded. */
const toFixDifference = ({ values }: EnsureComparison): FixDifference<Want> => {
  if (values.kind === "exit" || values.kind === "boolean") return { want: values.want }
  if (values.kind === "string") return { got: values.got, want: values.want }
  if (values.kind === "list") return { got: values.got, want: values.want }
  if (values.kind === "set") return { want: new Set(values.want), missing: values.missing, extra: values.extra }

  const { got, want, unmet, extra, nestedExtra, differing } = values
  return { got, want, unmet, extra, nestedExtra, differing }
}

/**
 * Runs `fix` as a command, or calls the script's function with its tools and its difference from `comparison`, and
 * catches what it throws.
 */
export const runFix = async (ctx: HandlerContext, fix: Fix<Want>, comparison: EnsureComparison): Promise<Result> => {
  const { shell, tools } = ctx.step
  const { changeTools } = tools

  // Discard what the function returns, because `attempt` would treat a returned `Error` as a thrown one.
  // Only a throw fails a fix.
  if (typeof fix === "function") {
    const difference = toFixDifference(comparison)
    return attempt(async () => {
      await fix(changeTools, difference)
    })
  }

  const stdout = await shell.exec(fix)
  if (isErr(stdout)) return stdout
}
