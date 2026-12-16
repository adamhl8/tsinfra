import type { Host } from "#index.ts"
import type { BrewPackages } from "#integrations/brew/entries.ts"
import { setUpBrewEnv } from "#integrations/brew/env.ts"
import { ensureBrewPackages } from "#integrations/brew/packages.ts"

export type { BrewPackages } from "#integrations/brew/entries.ts"

/** How `brewPackages` installs. */
export interface BrewOptions {
  /** Installs over apps and files brew didn't put there, instead of failing. */
  force?: boolean
}

// Throw before any step, because casks and App Store apps exist only on macOS.
const assertMacPackages = (h: Host, packages: BrewPackages) => {
  const { casks = [], mas = {} } = packages
  const { platform } = h.facts
  const macPackages = [...casks, ...Object.keys(mas)]
  if (platform === "darwin" || macPackages.length === 0) return
  const quotedPackages = macPackages.map((name) => `'${name}'`).join(", ")
  throw new Error(
    `'brewPackages' can install casks and App Store apps only on a 'darwin' host, but this host is '${platform}', and the script lists ${quotedPackages}`,
  )
}

/**
 * Installs `packages` with Homebrew, removes anything installed outside them, and cleans up after a change. Returns the
 * install step, for the `needs` of steps that use what it installs.
 */
export const brewPackages = async (h: Host, packages: BrewPackages, options: BrewOptions = {}) => {
  const { force = false } = options
  assertMacPackages(h, packages)
  const brewEnv = await setUpBrewEnv(h)

  const packagesResult = await ensureBrewPackages(h, packages, { force, brewEnv })
  const { env } = brewEnv
  await h.run("Remove unused brew dependencies", { after: [packagesResult], command: "brew autoremove", env })
  await h.run("Remove old brew versions and downloads", {
    after: [packagesResult],
    command: "brew cleanup --prune=all --scrub",
    env,
  })
  return packagesResult
}
