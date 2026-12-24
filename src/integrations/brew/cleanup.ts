import type { Host, StepNeeds } from "#index.ts"
import type { BrewEnv } from "#integrations/brew/env.ts"
import { filterLines } from "#integrations/utils.ts"

interface CleanupOptions {
  after: StepNeeds
  brewEnv: BrewEnv
}

// The start of a line `brew autoremove` prints for a formula it removes.
// The line goes on with its path and size, like `/opt/homebrew/Cellar/jq/1.8.0... (19 files, 1.4MB)`.
const UNINSTALLED_FORMULA = /^Uninstalling /v

// The line `brew cleanup` ends with when it frees any space.
const FREED_SPACE = /has freed approximately/v

/** Removes unused dependencies, old versions, and downloads after a change, and shows what that removed. */
export const cleanUpBrew = async (h: Host, options: CleanupOptions) => {
  const { after, brewEnv } = options
  const { env } = brewEnv

  await h.run("Remove unused brew dependencies", {
    after,
    command: async ({ exec }) => {
      const output = await exec("brew autoremove")
      return filterLines(output, UNINSTALLED_FORMULA)
    },
    env,
  })
  // Clean up last, because `brew autoremove` leaves a dependency's old version, and `brew cleanup` removes it.
  await h.run("Remove old brew versions and downloads", {
    after,
    command: async ({ exec }) => {
      const output = await exec("brew cleanup --prune=all --scrub")
      return filterLines(output, FREED_SPACE)
    },
    env,
  })
}
