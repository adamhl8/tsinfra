import { type } from "arktype"
import prettyMilliseconds from "pretty-ms"
import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { EnvOptions } from "#core/session/handlers/options/command.ts"
import type { HandlerOptions, NeedsOptions } from "#core/session/handlers/options/step.ts"
import { needsOptionsSchema, NO_NEEDS } from "#core/session/handlers/options/step.ts"
import type { AutoVerifyOptions } from "#core/session/handlers/options/verify.ts"
import { autoVerifySchema } from "#core/session/handlers/options/verify.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { runChange } from "#core/session/handlers/shared/change.ts"
import type { VerifyUntil } from "#core/session/handlers/shared/converge.ts"
import { converge } from "#core/session/handlers/shared/converge.ts"
import type { EnsureComparison } from "#core/session/handlers/shared/ensure/comparison.ts"
import { compareCheck } from "#core/session/handlers/shared/ensure/comparison.ts"
import type { Fix } from "#core/session/handlers/shared/ensure/fix.ts"
import { fixSchema, toFixDifference } from "#core/session/handlers/shared/ensure/fix.ts"
import { getHostCheckDetails } from "#core/session/handlers/shared/ensure/host-details.ts"
import type { CheckOptions } from "#core/session/handlers/shared/ensure/options.ts"
import { checkOptionsSchema, refuseCommandForRecordWant } from "#core/session/handlers/shared/ensure/options.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import { tagWant } from "#core/session/handlers/shared/ensure/want.ts"
import { promptUntil } from "#core/session/handlers/shared/prompt.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"
import type { WaitTiming } from "#core/session/handlers/shared/wait.ts"
import { nonEmptyStringSchema } from "#core/session/step.ts"

const VERIFY_NOW_SHORTCUT = "Enter to verify now"
const VERIFIED_TEXT = "verified"

/** `T` ties a check function's return type, and a fix function's difference, to `want`. */
export interface ManualOptions<T extends WantOf<T>> extends NeedsOptions, EnvOptions, CheckOptions<T> {
  /**
   * What tsinfra does first, which may be enough on its own: a command, or a function that runs several commands by
   * calling `exec`. A function also gets `want` and what the check found, as its `FixDifference`. It only runs in
   * `apply`.
   */
  fix?: Fix<T>
  /** What a person does when the check still differs, which the step prompts them to do. */
  prompt: string
  /**
   * Also runs the check every `interval` while the step waits for the person, not only when they press Enter. `true`
   * verifies with the defaults. Defaults to false.
   */
  autoVerify?: boolean | AutoVerifyOptions
}

// Validate the options at runtime too, because a script can get past the types, like with `as` or `@ts-ignore`.
// Set the defaults in a pipe, because ArkType only allows a default on a required key.
// Tag `want` with its kind in the same pipe, so later code switches on it instead of working the kind out again.
// Declare the input side, because `autoVerify`'s schema sets its own default.
const manualOptionsSchema = type
  .declare<HandlerOptions<ManualOptions<Want>>, { side: "in" }>()
  .type(
    needsOptionsSchema.merge(checkOptionsSchema).merge({
      "fix?": fixSchema,
      prompt: nonEmptyStringSchema,
      "autoVerify?": autoVerifySchema,
    }),
  )
  .narrow(refuseCommandForRecordWant)
  .pipe((options) => ({ autoVerify: false as const, needs: NO_NEEDS, ...options, want: tagWant(options.want) }))

/** The options after validation, with their defaults set and `want` tagged with its kind. */
export type ValidManualOptions = typeof manualOptionsSchema.infer

export const handleManual = async (
  ctx: HandlerContext<"manual">,
  options: unknown,
): Promise<Result<ChangeHandlerReturn<"manual">>> => {
  const { mode } = ctx.cli
  const { kind, shell, tools } = ctx.step
  const { readTools } = tools
  const { recordOptions, recordPrompt } = ctx.step.recorder

  const validOptions = validateInput(options, manualOptionsSchema, { inputLabel: "options", givenTo: kind })
  if (isErr(validOptions)) return validOptions

  const { want, check, fix, prompt, autoVerify, needs } = validOptions
  recordOptions({ autoVerify })

  const hasFix = fix !== undefined
  const runFix = hasFix
    ? async (_hostDetails: unknown, comparison: EnsureComparison) => runChange(ctx, fix, toFixDifference(comparison))
    : undefined

  // Wait for Enter alone without `autoVerify`.
  const autoVerifyTiming: WaitTiming =
    autoVerify === false
      ? { timeout: undefined, interval: undefined }
      : { timeout: autoVerify.timeout, interval: autoVerify.interval }
  const { interval } = autoVerifyTiming

  // Say that the check also runs on its own, so the person knows they don't have to press Enter.
  const enterAction =
    interval === undefined
      ? VERIFY_NOW_SHORTCUT
      : `${VERIFY_NOW_SHORTCUT} (verifying automatically every ${prettyMilliseconds(interval)})`

  const verifyWithPrompt: VerifyUntil = async (verifyOnce) =>
    promptUntil(ctx, prompt, verifyOnce, { ...autoVerifyTiming, enterAction, doneText: VERIFIED_TEXT })

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostCheckDetails(shell, readTools, check),
    compare: (hostCheckDetails) => compareCheck(hostCheckDetails, want),
    fix: runFix,
    verify: verifyWithPrompt,
  })

  // Record the prompt where `apply` would prompt, because `plan` stops before the fix and the prompt.
  if (mode === "plan" && status === "changed") recordPrompt({ text: prompt, when: hasFix ? "mayPrompt" : "willPrompt" })

  return withChangeStepResult(ctx, status)
}
