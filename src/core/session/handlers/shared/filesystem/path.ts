import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HomeDirectory } from "#core/hosts/prepare/host-details/facts/home.ts"
import type { InputDescription } from "#core/session/handlers/shared/validate-input.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"
import { absolutePathSchema, noParentSegmentSchema, resolvePath } from "#core/shared/host-path.ts"

/** Validates a path the script gave a step, and resolves it with `resolvePath`. */
export const validateHostPath = (
  writtenPath: unknown,
  home: HomeDirectory,
  description: InputDescription,
): Result<string> => {
  const { inputLabel, givenTo } = description

  const validPath = validateInput(writtenPath, absolutePathSchema, description)
  if (isErr(validPath)) return validPath

  // Leave out `reason`, because it describes a relative path.
  const validSegmentsPath = validateInput(validPath, noParentSegmentSchema, { inputLabel, givenTo })
  if (isErr(validSegmentsPath)) return validSegmentsPath

  return resolvePath(validSegmentsPath, home)
}
