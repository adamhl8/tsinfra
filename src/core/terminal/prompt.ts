import process from "node:process"

import { STATUS_COLORS, styleMuted, styleValue, styleWarning } from "#styles.ts"

/** The shortcut that skips the host a prompt is for. */
export const SKIP_HOST_SHORTCUT = "Ctrl-D to skip this host"

/** The shortcut that ends the whole run. */
export const CANCEL_RUN_SHORTCUT = "Ctrl-C to cancel the entire run"

/**
 * Formats the prompt's keyboard shortcuts on one line after `press`, like `press Enter to verify now · Ctrl-D to ...`.
 * Mutes them so the question after them stands out.
 */
export const keyboardShortcutsElement = (shortcuts: string[]): string => styleMuted(`press ${shortcuts.join(" · ")}`)

/** Formats a name in the prompt, like the host's or the user's, in the value color, because it's the script's. */
export const promptNameElement = (name: string): string => styleValue(name)

/** Formats a warning in the prompt, like that it moves on, in the warning color. */
export const promptWarningElement = (warning: string): string => styleWarning(warning)

/** Formats that the work a prompt asked for is done, in the color of `= unchanged`, because the step is now in sync. */
export const promptSuccessElement = (text: string): string => STATUS_COLORS.unchanged(text)

/** Warns that the run moves on to the next host, after `reason` when there is one, with a blank line after it. */
export const warnSkippingHost = (reason?: string) => {
  const warning = reason === undefined ? "skipping host" : `${reason}, skipping host`
  process.stderr.write(`${promptWarningElement(warning)}\n\n`)
}
