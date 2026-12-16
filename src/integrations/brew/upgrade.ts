import { type } from "arktype"
import { pick } from "remeda"

import type { Host, StepNeeds } from "#index.ts"
import type { BrewEnv } from "#integrations/brew/env.ts"

interface UpgradeOptions {
  needs: StepNeeds
  greedy: boolean
  brewEnv: BrewEnv
}

/** A version for each formula and each cask, by name, like `{ brew: { git: "2.52.0" }, cask: {} }`. */
interface BrewVersions {
  brew: Record<string, string>
  cask: Record<string, string>
}

type Versioned = [name: string, version: string]

// Reads `brew outdated --json=v2` into the newest version of each package.
// Leave out pinned formulae because `brew upgrade` skips them.
// Leave out `version :latest` casks because `--greedy` always lists them, even right after an upgrade.
const outdatedVersionsSchema = type("string.json.parse")
  .to({
    formulae: type({ name: "string", current_version: "string", pinned: "boolean" }).array(),
    casks: type({ name: "string", current_version: "string" }).array(),
  })
  .pipe(({ formulae, casks }): BrewVersions => ({
    brew: Object.fromEntries(
      formulae.filter(({ pinned }) => !pinned).map(({ name, current_version }): Versioned => [name, current_version]),
    ),
    cask: Object.fromEntries(
      casks
        .filter(({ current_version }) => current_version !== "latest")
        .map(({ name, current_version }): Versioned => [name, current_version]),
    ),
  }))

// Reads `brew info --json=v2 --installed` into the installed version of each package.
// Take a formula's last keg because brew sorts them oldest first.
// Key formulae by `full_name` because that's the name `brew outdated` gives.
const installedVersionsSchema = type("string.json.parse")
  .to({
    formulae: type({ full_name: "string", installed: type({ version: "string" }).array() }).array(),
    casks: type({ token: "string", installed: "string | null" }).array(),
  })
  .pipe(({ formulae, casks }): BrewVersions => ({
    brew: Object.fromEntries(
      formulae.flatMap(({ full_name, installed }): Versioned[] => {
        const version = installed.at(-1)?.version
        return version === undefined ? [] : [[full_name, version]]
      }),
    ),
    cask: Object.fromEntries(
      casks.flatMap(({ token, installed }): Versioned[] => (installed === null ? [] : [[token, installed]])),
    ),
  }))

/** Upgrades every outdated formula and cask, dependencies included. */
export const upgradeBrewPackages = async (h: Host, options: UpgradeOptions) => {
  const { needs, greedy, brewEnv } = options
  const greedyFlag = greedy ? " --greedy" : ""
  // Read `brew outdated` because it also covers dependencies the script doesn't list.
  const outdatedJson = await h.read(`brew outdated --json=v2${greedyFlag}`, { env: brewEnv.env })
  const outdated = outdatedVersionsSchema.assert(outdatedJson)

  return h.ensure("Upgrade brew packages", {
    needs,
    want: outdated,
    // Report the installed version of each outdated package, so the plan shows each upgrade as `old -> new`.
    // Read `brew info`, because `brew outdated` stops listing a package once it's upgraded.
    check: async ({ read }) => {
      const installedJson = await read("brew info --json=v2 --installed")
      const installed = installedVersionsSchema.assert(installedJson)
      return {
        brew: pick(installed.brew, Object.keys(outdated.brew)),
        cask: pick(installed.cask, Object.keys(outdated.cask)),
      }
    },
    fix: `brew upgrade${greedyFlag}`,
    env: brewEnv.env,
    secretEnv: brewEnv.secretEnv,
  })
}
