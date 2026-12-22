import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { compareFile } from "#core/session/handlers/file/comparison.ts"
import { getHostFileDetails } from "#core/session/handlers/file/host-file-details.ts"
import { fileOptionsSchema } from "#core/session/handlers/file/options.ts"
import { resolveContent } from "#core/session/handlers/file/resolved-content.ts"
import { buildValidateCommand } from "#core/session/handlers/file/validate-command.ts"
import type { FileWrite } from "#core/session/handlers/file/write.ts"
import { writeFile } from "#core/session/handlers/file/write.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { converge } from "#core/session/handlers/shared/converge.ts"
import { claimPathAttributes } from "#core/session/handlers/shared/filesystem/attributes/claims.ts"
import { validateHostPath } from "#core/session/handlers/shared/filesystem/path.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"
import { contentSchema, INVALID_CONTENT_REASON } from "#core/shared/content.ts"

export const handleFile = async (
  ctx: HandlerContext<"file">,
  path: unknown,
  content: unknown,
  options: unknown = {},
): Promise<Result<ChangeHandlerReturn<"file">>> => {
  const { home } = ctx.host.facts
  const { kind, shell } = ctx.step
  const { recordOptions } = ctx.step.recorder

  const absolutePath = validateHostPath(path, home, { inputLabel: "path", givenTo: kind })
  if (isErr(absolutePath)) return absolutePath

  const validContent = validateInput(content, contentSchema, {
    inputLabel: "content",
    givenTo: kind,
    reason: INVALID_CONTENT_REASON,
  })
  if (isErr(validContent)) return validContent

  const validOptions = validateInput(options, fileOptionsSchema, { inputLabel: "options", givenTo: kind })
  if (isErr(validOptions)) return validOptions

  const resolvedContent = await resolveContent(validContent)
  if (isErr(resolvedContent)) return resolvedContent

  const { needs, validate, secret, overwrite } = validOptions

  const validateCommand = buildValidateCommand(validate)
  if (isErr(validateCommand)) return validateCommand

  // Record `validate` as the command it built, because the script passed a function.
  recordOptions({ validate: validateCommand, secret, overwrite })

  // Claim the file's attributes before `converge`, so a conflict fails in `plan` too, even for a step that waits.
  const attributeClaimResult = claimPathAttributes(ctx, absolutePath, validOptions)
  if (isErr(attributeClaimResult)) return attributeClaimResult

  const fileWrite: FileWrite = { resolvedContent, validateCommand }

  const status = await converge(ctx, {
    needs,
    getHostDetails: async () => getHostFileDetails(shell, absolutePath),
    compare: async (hostFileDetails) => compareFile(ctx, hostFileDetails, resolvedContent, validOptions),
    fix: async (hostFileDetails) => writeFile(ctx, hostFileDetails, fileWrite, validOptions),
    verify: true,
  })

  return withChangeStepResult(ctx, status)
}
