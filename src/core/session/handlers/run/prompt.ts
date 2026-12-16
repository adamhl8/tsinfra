import type { Result } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { promptUntil } from "#core/session/handlers/shared/prompt.ts"

const DONE_SHORTCUT = "Enter when it's done"
const DONE_TEXT = "done"

// Wait for Enter alone, with no timeout, because only the person knows when the work is done.
const PROMPT_RUN_WAIT = { timeout: undefined, interval: undefined, enterAction: DONE_SHORTCUT, doneText: DONE_TEXT }

// Take Enter as done, because a run has no check to verify the person's work with.
// oxlint-disable-next-line typescript/require-await - `promptUntil` takes a check, which returns a promise
const isDoneAtEnter = async (): Promise<Result<boolean>> => true

/** Prompts a person with a run's `prompt`, and returns once they press Enter to say the work is done. */
export const promptUntilEnter = async (ctx: HandlerContext<"run">, prompt: string): Promise<Result<true>> =>
  promptUntil(ctx, prompt, isDoneAtEnter, PROMPT_RUN_WAIT)
