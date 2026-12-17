import type { Host } from "#index.ts"
import type { BrewPackages } from "#integrations/brew/entries.ts"
import { setUpBrewEnv } from "#integrations/brew/env.ts"
import { ensureBrewPackages } from "#integrations/brew/packages.ts"
import { upgradeBrewPackages } from "#integrations/brew/upgrade.ts"

export type { BrewPackages } from "#integrations/brew/entries.ts"

/** How `brewPackages` updates brew, installs, and upgrades. */
export interface BrewOptions {
  /** Runs `brew update --force` first, in `plan` too, so the steps after it see the newest versions. Defaults to `true`. */
  updateBrew?: boolean
  /** Upgrades every outdated formula and cask, dependencies included. It doesn't upgrade App Store apps or uv tools. */
  upgrade?: boolean
  /** With `upgrade`, also upgrades casks that update themselves. */
  greedy?: boolean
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
 * install step, for the `needs` of steps that use what it installs. Leaves out the upgrade step, because upgrades are
 * usually pending.
 */
export const brewPackages = async (h: Host, packages: BrewPackages, options: BrewOptions = {}) => {
  const { updateBrew = true, upgrade = false, greedy = false, force = false } = options
  assertMacPackages(h, packages)
  const brewEnv = await setUpBrewEnv(h)
  const { env } = brewEnv

  // Read the update so it runs in `plan` too, because only `brew update` refreshes the taps' package lists.
  if (updateBrew) await h.read("brew update --force", { env })

  const packagesResult = await ensureBrewPackages(h, packages, { force, brewEnv })
  const changeResults = [packagesResult]
  if (upgrade) {
    const upgradeResult = await upgradeBrewPackages(h, { needs: [packagesResult], greedy, brewEnv })
    changeResults.push(upgradeResult)
  }

  await h.run("Remove unused brew dependencies", { after: changeResults, command: "brew autoremove", env })
  await h.run("Remove old brew versions and downloads", {
    after: changeResults,
    command: "brew cleanup --prune=all --scrub",
    env,
  })
  return packagesResult
}
