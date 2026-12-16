import prettyMilliseconds from "pretty-ms"
import type { Result } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import type { ValidManualOptions } from "#core/session/handlers/manual/options.ts"
import type { VerifyOnce } from "#core/session/handlers/shared/converge.ts"
import { promptUntil } from "#core/session/handlers/shared/prompt.ts"
import type { WaitTiming } from "#core/session/handlers/shared/wait.ts"

const VERIFY_NOW_SHORTCUT = "Enter to verify now"
const VERIFIED_TEXT = "verified"

/** Prompts a person with a manual step's `prompt`, and returns once the check matches at Enter or on its own. */
export const promptUntilVerified = async (
  ctx: HandlerContext<"manual">,
  prompt: string,
  autoVerify: ValidManualOptions["autoVerify"],
  verifyOnce: VerifyOnce,
): Promise<Result<true>> => {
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

  return promptUntil(ctx, prompt, verifyOnce, { ...autoVerifyTiming, enterAction, doneText: VERIFIED_TEXT })
}
