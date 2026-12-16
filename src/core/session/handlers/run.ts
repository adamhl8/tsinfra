import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { runOptionsSchema } from "#core/session/handlers/run/options.ts"
import { promptUntilEnter } from "#core/session/handlers/run/prompt.ts"
import { evaluateTrigger } from "#core/session/handlers/run/trigger.ts"
import type { ChangeHandlerReturn } from "#core/session/handlers/shared/change-step-result.ts"
import { withChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import { runChange } from "#core/session/handlers/shared/change.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"

export const handleRun = async (
  ctx: HandlerContext<"run">,
  options: unknown,
): Promise<Result<ChangeHandlerReturn<"run">>> => {
  const { mode } = ctx.cli
  const { savedStateManager } = ctx.host
  const { name: stepName, kind } = ctx.step
  const { recordPrompt } = ctx.step.recorder

  const validOptions = validateInput(options, runOptionsSchema, { inputLabel: "options", givenTo: kind })
  if (isErr(validOptions)) return validOptions

  const { after, command, prompt } = validOptions
  const hasCommand = command !== undefined

  const triggerStatus = evaluateTrigger(ctx, after)
  if (triggerStatus === "unchanged") return withChangeStepResult(ctx, triggerStatus)
  if (mode === "plan") {
    // Record a prompt run's prompt where `apply` would prompt, because `plan` stops before it.
    if (!hasCommand) recordPrompt({ text: prompt, when: "willPrompt" })
    return withChangeStepResult(ctx, triggerStatus)
  }

  // Open the run's own change before its command or its prompt, so a run that follows this one still triggers if the
  // host stops after it.
  const openChangeResult = await savedStateManager.openChange(stepName)
  if (isErr(openChangeResult)) return openChangeResult

  if (hasCommand) {
    const changeResult = await runChange(ctx, command)
    if (isErr(changeResult)) return changeResult
  } else {
    const promptResult = await promptUntilEnter(ctx, prompt)
    if (isErr(promptResult)) return promptResult
  }

  // Record the run on the open changes it followed, so a later apply knows it already ran after them.
  // Fail the step when that fails, because the run then triggers again next time, which is safe.
  if (after !== "always") {
    const followedStepNames = after.map(({ name }) => name)
    const followUpRecord = await savedStateManager.recordFollowUp(stepName, followedStepNames)
    if (isErr(followUpRecord)) return followUpRecord
  }

  return withChangeStepResult(ctx, triggerStatus)
}
