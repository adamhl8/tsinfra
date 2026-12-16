import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { compareDir } from "#core/session/handlers/dir/comparison.ts"
import { getHostDirDetails } from "#core/session/handlers/dir/host-dir-details.ts"
import { dirOptionsSchema } from "#core/session/handlers/dir/options.ts"
import { writeDir } from "#core/session/handlers/dir/write.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { converge } from "#core/session/handlers/shared/converge.ts"
import { claimPathAttributes } from "#core/session/handlers/shared/filesystem/attributes/claims.ts"
import { validateHostPath } from "#core/session/handlers/shared/filesystem/path.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"

export const handleDir = async (
  ctx: HandlerContext<"dir">,
  path: unknown,
  options: unknown = {},
): Promise<Result<ChangeHandlerReturn<"dir">>> => {
  const { home } = ctx.host.facts
  const { kind, shell } = ctx.step

  const absolutePath = validateHostPath(path, home, { inputLabel: "path", givenTo: kind })
  if (isErr(absolutePath)) return absolutePath

  const validOptions = validateInput(options, dirOptionsSchema, { inputLabel: "options", givenTo: kind })
  if (isErr(validOptions)) return validOptions

  const { needs } = validOptions

  // Claim the directory's attributes before `converge`, so a conflict fails in `plan` too, even for a step that waits.
  const attributeClaimResult = claimPathAttributes(ctx, absolutePath, validOptions)
  if (isErr(attributeClaimResult)) return attributeClaimResult

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostDirDetails(shell, absolutePath),
    compare: async (hostDirDetails) => compareDir(ctx, hostDirDetails, validOptions),
    fix: async (hostDirDetails) => writeDir(ctx, hostDirDetails, validOptions),
    verify: true,
  })

  return withChangeStepResult(ctx, status)
}
