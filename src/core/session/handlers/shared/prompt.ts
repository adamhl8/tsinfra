import process from "node:process"

import type { Result } from "ts-explicit-errors"
import { err, isErr } from "ts-explicit-errors"

import type { HandlerContext } from "#core/session/context.ts"
import { toFailedVerifyMessage } from "#core/session/handlers/shared/converge.ts"
import type { WaitTiming } from "#core/session/handlers/shared/wait.ts"
import { waitUntil } from "#core/session/handlers/shared/wait.ts"
import {
  CANCEL_RUN_SHORTCUT,
  keyboardShortcutsElement,
  promptSuccessElement,
  promptWarningElement,
  SKIP_HOST_SHORTCUT,
  warnSkippingHost,
} from "#core/terminal/prompt.ts"
import { openKeyReader } from "#core/terminal/read-keys.ts"

const CANT_PROMPT_MESSAGE = "can't prompt, because stdin or stderr isn't a terminal"
const SKIPPED_MESSAGE = "skipped at the prompt"
// Say a check's result in `verify`'s words, because these checks are the step's verify phase.
// Only a check makes `isDone` return false, so only a step with one shows these.
// Say what comes next, so the warning after an Enter doesn't read as the end of the step.
const VERIFY_AGAIN_WARNING = `${toFailedVerifyMessage()}, press Enter to verify again`

/**
 * What a step prompts with, beside its prompt, and how it waits for the person: at each Enter, and every `interval` too
 * when there is one.
 */
interface PromptUntilOptions extends WaitTiming {
  /** What Enter does, shown first among the keyboard shortcuts, like `Enter to verify now`. */
  enterAction: string
  /** What the terminal says once `isDone` returns true, like `verified`. */
  doneText: string
}

/**
 * Prompts a person to do the step's work on the terminal, and asks `isDone` at each Enter, and every `interval` when
 * there is one, until it returns true. Fails at the timeout, at Ctrl-D, which skips the host, or when `isDone` fails.
 * Records the prompt once it can show.
 */
export const promptUntil = async (
  ctx: HandlerContext,
  prompt: string,
  isDone: () => Promise<Result<boolean>>,
  options: PromptUntilOptions,
): Promise<Result<true>> => {
  const { terminal } = ctx.cli
  const { recordPrompt } = ctx.step.recorder
  const { timeout, interval, enterAction, doneText } = options
  const { stderr } = process

  if (!terminal.canPrompt) return err(CANT_PROMPT_MESSAGE, undefined)

  // Record the prompt before anything else can fail, so a failure after it shows keeps it. Show it as recorded, masked.
  const recordedPrompt = recordPrompt({ text: prompt, when: "prompted" })

  const giveBack = await terminal.borrow()
  // Open the key reader before printing, so raw mode keeps the terminal from echoing what's typed at the prompt.
  const keyReader = openKeyReader()

  try {
    const promptLines = [
      keyboardShortcutsElement([enterAction, SKIP_HOST_SHORTCUT, CANCEL_RUN_SHORTCUT]),
      recordedPrompt,
    ]
    stderr.write(`${promptLines.join("\n")}\n`)

    // Note when Enter starts a try, because only a try the person asked for says that the work isn't done.
    let isTryAtEnter = false
    // Fail at Ctrl-D, so the wait ends there.
    const waitForEnter = async (): Promise<Result> => {
      const key = await keyReader.nextKey()
      if (key === "skip") return err(SKIPPED_MESSAGE, undefined)
      isTryAtEnter = true
    }

    // Say when `isDone` returns false after an Enter, because the person pressed it and waits for the result.
    const tryAndWarn = async (): Promise<Result<boolean>> => {
      const isDoneNow = await isDone()
      if (isDoneNow === false && isTryAtEnter) stderr.write(`${promptWarningElement(VERIFY_AGAIN_WARNING)}\n`)
      isTryAtEnter = false
      return isDoneNow
    }
    const isWorkDone = await waitUntil(tryAndWarn, { timeout, interval, trigger: waitForEnter })

    // Skip the host whenever Ctrl-D was pressed, even during a check that then matched, so Ctrl-D always wins.
    if (keyReader.isSkipped()) {
      warnSkippingHost()
      return err(SKIPPED_MESSAGE, undefined)
    }

    // Leave a blank line after a check that fails, the same as after a match.
    if (isErr(isWorkDone)) {
      stderr.write("\n")
      return isWorkDone
    }

    // Fail at the timeout with the words the terminal warns with, so the report says what the person saw.
    // The timeout is the only way the wait ends with the work not done.
    if (!isWorkDone) {
      const failedVerifyMessage = toFailedVerifyMessage(timeout)
      warnSkippingHost(failedVerifyMessage)
      return err(failedVerifyMessage, undefined)
    }

    // Say the work is done, because with `autoVerify` nothing else marks the moment it was.
    // Leave a blank line before what comes next, like the sudo prompt after a right password.
    stderr.write(`${promptSuccessElement(doneText)}\n\n`)
    return isWorkDone
  } finally {
    keyReader.close()
    giveBack()
  }
}
