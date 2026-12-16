import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { compareLink } from "#core/session/handlers/link/comparison.ts"
import { getHostLinkDetails } from "#core/session/handlers/link/host-link-details.ts"
import { linkOptionsSchema } from "#core/session/handlers/link/options.ts"
import { writeLink } from "#core/session/handlers/link/write.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { converge } from "#core/session/handlers/shared/converge.ts"
import { claimPathAttributes } from "#core/session/handlers/shared/filesystem/attributes/claims.ts"
import { validateHostPath } from "#core/session/handlers/shared/filesystem/path.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"

// Write the reason here, because a relative target is a different mistake from a relative path.
const INVALID_TARGET_REASON =
  "must be an absolute path, like '/etc/...' or '~/...', because a relative target is resolved from the link's directory"

export const handleLink = async (
  ctx: HandlerContext<"link">,
  path: unknown,
  target: unknown,
  options: unknown = {},
): Promise<Result<ChangeHandlerReturn<"link">>> => {
  const { home } = ctx.host.facts
  const { kind, shell } = ctx.step
  const { recordOptions } = ctx.step.recorder

  const absolutePath = validateHostPath(path, home, { inputLabel: "path", givenTo: kind })
  if (isErr(absolutePath)) return absolutePath

  const absoluteTarget = validateHostPath(target, home, {
    inputLabel: "target",
    givenTo: kind,
    reason: INVALID_TARGET_REASON,
  })
  if (isErr(absoluteTarget)) return absoluteTarget

  const validOptions = validateInput(options, linkOptionsSchema, { inputLabel: "options", givenTo: kind })
  if (isErr(validOptions)) return validOptions

  const { needs, force, targetAttributes } = validOptions
  recordOptions({ force })

  // Claim the target's attributes before `converge`, so a conflict fails in `plan` too, even for a step that waits.
  const targetAttributeClaimResult = claimPathAttributes(ctx, absoluteTarget, targetAttributes)
  if (isErr(targetAttributeClaimResult)) return targetAttributeClaimResult

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostLinkDetails(shell, absolutePath, absoluteTarget),
    compare: async (hostLinkDetails) => compareLink(ctx, hostLinkDetails, absoluteTarget, validOptions),
    fix: async (hostLinkDetails) => writeLink(ctx, hostLinkDetails, absoluteTarget, validOptions),
    verify: true,
  })

  return withChangeStepResult(ctx, status)
}
