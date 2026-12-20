import type { Exec, Platform, ReadTools } from "#index.ts"
import { LPSTAT_ENV, parseDefault } from "#integrations/printers/lpstat.ts"

// The default that follows the last printer used, which can never be a printer's name, because a name has no spaces.
export const LAST_USED = "last used"

// The domain and key macOS keeps "Default printer: Last Printer Used" in.
const USE_LAST_PRINTER = "org.cups.PrintingPrefs UseLastPrinter"

/** Returns whether macOS follows the last printer used, which it does while `UseLastPrinter` is unset. */
const readUsesLastPrinter = async ({ inspect }: ReadTools) => {
  const { stdout, stderr, exitCode } = await inspect(`defaults read ${USE_LAST_PRINTER}`)
  if (exitCode === 0) return stdout === "1"
  // Match the error `defaults` prints for a key that isn't set.
  if (exitCode === 1 && stderr.includes("does not exist")) return true
  throw new Error(`'defaults read ${USE_LAST_PRINTER}' failed with exit code ${exitCode}`)
}

/** Returns the default printer's name, or `LAST_USED`, or undefined when there's none. */
export const readDefault = async (tools: ReadTools, platform: Platform) => {
  if (platform === "darwin" && (await readUsesLastPrinter(tools))) return LAST_USED
  const output = await tools.read("lpstat -d", { env: LPSTAT_ENV })
  return parseDefault(output)
}

/** Makes the printer `defaultPrinter` names the default, or has macOS follow the last printer used for `LAST_USED`. */
export const setDefault = async (exec: Exec, defaultPrinter: string, platform: Platform) => {
  if (defaultPrinter === LAST_USED) {
    await exec(`defaults write ${USE_LAST_PRINTER} -bool true`)
    return
  }
  if (platform === "darwin") await exec(`defaults write ${USE_LAST_PRINTER} -bool false`)
  // Name the variable `PRINTER_NAME`, because CUPS reads `PRINTER` as the user's default printer.
  const defaultEnv = { env: { PRINTER_NAME: defaultPrinter } }
  await exec('sudo lpadmin -d "$PRINTER_NAME"', defaultEnv)
  // Set this user's default too, because their `~/.cups/lpoptions` wins over the server's.
  // On macOS it also sets the last printer used on the current network.
  // Hide its output, because it prints the printer's options.
  await exec('lpoptions -d "$PRINTER_NAME" >/dev/null', defaultEnv)
}
