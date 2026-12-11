import process from "node:process"

/** The control machine's terminal, which the CLI lends a step that asks a person to do its work. */
export interface Terminal {
  /** Whether a person can see a prompt on it and type at it. */
  canPrompt: boolean
  /** Waits for the terminal, takes it, and resolves to the function that gives it back. */
  borrow: () => Promise<() => void>
}

/**
 * Returns whether stdin and stderr are both terminals, so a person sees a prompt and can type at it. Checks stderr too,
 * because a prompt goes there, and a run with stderr redirected would wait on a prompt nobody sees.
 */
export const isInteractiveTerminal = (): boolean => process.stdin.isTTY && process.stderr.isTTY
