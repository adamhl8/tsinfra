import type { Host } from "#index.ts"
import type { BrewPackages } from "#integrations/brew/entries.ts"
import {
  parseBrewfile,
  parseOrphans,
  SKIP_LISTS_COMMAND,
  skipListsSchema,
  toAppLabels,
  toBrewfile,
  toSkippedEntries,
  toWantedEntries,
  unionEntries,
} from "#integrations/brew/entries.ts"
import type { BrewEnv } from "#integrations/brew/env.ts"

interface PackagesOptions {
  force: boolean
  brewEnv: BrewEnv
}

/** Installs `packages` and removes anything installed outside them, orphaned dependencies included, without upgrading. */
export const ensureBrewPackages = async (h: Host, packages: BrewPackages, options: PackagesOptions) => {
  const { force, brewEnv } = options
  const { mas = {} } = packages
  const forceFlag = force ? " --force" : ""
  const brewfile = toBrewfile(packages)
  const appLabels = toAppLabels(mas)
  const wanted = toWantedEntries(packages, appLabels)

  return h.ensure("Brew packages", {
    want: wanted,
    // Read `brew bundle dump` because it prints what's installed on request in the Brewfile format.
    // Keep entry types `BrewPackages` doesn't list, like `vscode`, because `brew bundle cleanup` removes them too.
    // Add orphaned dependencies because the dump leaves them out, and `brew bundle cleanup` removes them.
    // Count entries that brew bundle skips as installed, like `brew bundle check` does.
    check: async ({ read }) => {
      const dump = await read("brew bundle dump --file=-")
      const autoremoveOutput = await read("brew autoremove --dry-run")
      const skipListsJson = await read(SKIP_LISTS_COMMAND)
      const installed = parseBrewfile(dump, appLabels)
      const orphans = { brew: parseOrphans(autoremoveOutput) }
      const skipped = toSkippedEntries(packages, skipListsSchema.assert(skipListsJson))
      return unionEntries([installed, orphans, skipped])
    },
    fix: async ({ exec }, { unmet, extra, nestedExtra }) => {
      if (Object.keys(unmet).length > 0) await exec(`brew bundle install${forceFlag} --file=-`, { input: brewfile })
      const hasExtra = Object.keys(extra).length > 0 || nestedExtra.length > 0
      if (!hasExtra) return
      // Mark extra formulae as dependencies first, because `brew bundle cleanup` keeps one that a listed package needs.
      // The dump stops listing them once they aren't installed on request.
      const extraFormulae = nestedExtra.find(({ path: [entryType] }) => entryType === "brew")?.value ?? []
      const quotedFormulae = extraFormulae.map((formula) => `'${formula}'`).join(" ")
      if (extraFormulae.length > 0) await exec(`brew tab --no-installed-on-request ${quotedFormulae}`)
      await exec("brew bundle cleanup --force --file=-", { input: brewfile })
    },
    // Keep this step from upgrading, so a plan shows only installs and removals here.
    env: { ...brewEnv.env, HOMEBREW_BUNDLE_NO_UPGRADE: "1" },
    secretEnv: brewEnv.secretEnv,
  })
}
