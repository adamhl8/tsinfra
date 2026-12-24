import type { Host } from "#index.ts"
import { PRIVATE_EXECUTABLE_MODE } from "#index.ts"

/** The variables every brew command gets. */
export interface BrewEnv {
  env: Record<string, string>
  secretEnv: Record<string, string>
}

// Turn off what brew does by itself around an install or upgrade.
// It would update itself before the installs `brew bundle` runs.
// It would remove old versions after, which leaves them out of the space the cleanup run says it freed.
const NO_AUTOMATIC_WORK = { HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_INSTALL_CLEANUP: "1" }

// Name the variable `HOMEBREW_*` because `bin/brew` drops most others.
// Keep "PASSWORD" in it so brew hides it from cask and formula code while loading them.
const ASKPASS_HELPER = `#!/bin/sh\nprintf '%s\\n' "$HOMEBREW_SUDO_PASSWORD"\n`

/**
 * Returns the variables every brew command gets. On a host with a sudo password, it writes an askpass helper first,
 * because brew runs `sudo` itself for some casks, and tsinfra's `sudo` function doesn't reach it.
 */
export const setUpBrewEnv = async (h: Host): Promise<BrewEnv> => {
  const { tsinfraDirectory, sudoPassword } = h.meta
  if (sudoPassword === undefined) return { env: NO_AUTOMATIC_WORK, secretEnv: {} }

  const askpassPath = `${tsinfraDirectory}/brew/askpass.sh`
  await h.file(askpassPath, ASKPASS_HELPER, { mode: PRIVATE_EXECUTABLE_MODE })
  // Set `DISPLAY` because `mas` runs `sudo` without `-A`.
  // With no terminal, `sudo` uses `SUDO_ASKPASS` only when `DISPLAY` is set, to any value.
  return {
    env: { ...NO_AUTOMATIC_WORK, SUDO_ASKPASS: askpassPath, DISPLAY: "none" },
    secretEnv: { HOMEBREW_SUDO_PASSWORD: sudoPassword },
  }
}
