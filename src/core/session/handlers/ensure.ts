import type { Result } from "ts-explicit-errors"
import { err, isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { ensureOptionsSchema } from "#core/session/handlers/ensure/options.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { runChange } from "#core/session/handlers/shared/change.ts"
import type { VerifyUntil } from "#core/session/handlers/shared/converge.ts"
import { converge, toFailedVerifyMessage } from "#core/session/handlers/shared/converge.ts"
import { compareCheck } from "#core/session/handlers/shared/ensure/comparison.ts"
import { toFixDifference } from "#core/session/handlers/shared/ensure/fix.ts"
import { getHostCheckDetails } from "#core/session/handlers/shared/ensure/host-details.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"
import { waitUntil } from "#core/session/handlers/shared/wait.ts"

export const handleEnsure = async (
  ctx: HandlerContext<"ensure">,
  options: unknown,
): Promise<Result<ChangeHandlerReturn<"ensure">>> => {
  const { kind, shell, tools } = ctx.step
  const { readTools } = tools
  const { recordOptions } = ctx.step.recorder

  const validOptions = validateInput(options, ensureOptionsSchema, { inputLabel: "options", givenTo: kind })
  if (isErr(validOptions)) return validOptions

  const { want, check, fix, verify, needs } = validOptions
  recordOptions({ verify })

  // Fail when the wait's timeout passes, in its own words, because only the wait knows its timeout.
  const verifyAfterFix: boolean | VerifyUntil =
    typeof verify === "boolean"
      ? verify
      : async (verifyOnce) => {
          const isInSync = await waitUntil(verifyOnce, { ...verify, trigger: undefined })
          if (isErr(isInSync)) return isInSync
          if (!isInSync) return err(toFailedVerifyMessage(verify.timeout), undefined)
          return isInSync
        }

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostCheckDetails(shell, readTools, check),
    compare: (hostCheckDetails) => compareCheck(hostCheckDetails, want),
    fix: async (_hostDetails, comparison) => runChange(ctx, fix, toFixDifference(comparison)),
    verify: verifyAfterFix,
  })

  return withChangeStepResult(ctx, status)
}
