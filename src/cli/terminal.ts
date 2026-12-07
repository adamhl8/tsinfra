import type { ProgressDisplay } from "#cli/progress.ts"
import type { Terminal } from "#core/terminal.ts"
import { isInteractiveTerminal } from "#core/terminal.ts"

/** Builds the terminal every host shares. Borrowing it pauses the progress display, and giving it back resumes it. */
export const createTerminal = (progressDisplay: ProgressDisplay): Terminal => ({
  canPrompt: isInteractiveTerminal(),
  // oxlint-disable-next-line typescript/require-await - `borrow` waits for nothing until hosts can run at once
  borrow: async () => {
    progressDisplay.pause()
    return progressDisplay.resume
  },
})
