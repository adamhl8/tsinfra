import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { manualOptionsSchema } from "#core/session/handlers/manual/options.ts"
import { promptUntilVerified } from "#core/session/handlers/manual/prompt.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { runChange } from "#core/session/handlers/shared/change.ts"
import { converge } from "#core/session/handlers/shared/converge.ts"
import type { EnsureComparison } from "#core/session/handlers/shared/ensure/comparison.ts"
import { compareCheck } from "#core/session/handlers/shared/ensure/comparison.ts"
import { toFixDifference } from "#core/session/handlers/shared/ensure/fix.ts"
import { getHostCheckDetails } from "#core/session/handlers/shared/ensure/host-details.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"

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

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostCheckDetails(shell, readTools, check),
    compare: (hostCheckDetails) => compareCheck(hostCheckDetails, want),
    fix: runFix,
    verify: async (verifyOnce) => promptUntilVerified(ctx, prompt, autoVerify, verifyOnce),
  })

  // Record the prompt where `apply` would prompt, because `plan` stops before the fix and the prompt.
  if (mode === "plan" && status === "changed") recordPrompt({ text: prompt, when: hasFix ? "mayPrompt" : "willPrompt" })

  return withChangeStepResult(ctx, status)
}
