import type { Host } from "#index.ts"
import { parseGlobals, toSpecByName } from "#integrations/bun/globals.ts"

// The command that moves every global package and dependency to the newest version its range allows.
const UPDATE_GLOBALS = "bun update -g"

const toQuotedArgs = (values: readonly string[]) => values.map((value) => `'${value}'`).join(" ")

/**
 * Makes the global Bun packages exactly `specs`, each on the newest version its spec allows, and updates their
 * dependencies on every apply. A spec is a package name, for its `latest` tag, or a name with a range or a tag, like
 * `pnpm@11`. Returns the packages step, for the `needs` of steps that use what it installs.
 */
export const bunGlobals = async (h: Host, specs: readonly string[]) => {
  const specByName = toSpecByName(specs)
  const wanted: Record<string, string> = {}
  for (const spec of specs)
    // oxlint-disable-next-line no-await-in-loop - read one version at a time, so the record keeps its reads in order
    wanted[spec] = await h.read(`bun info '${spec}' version`)

  const packagesResult = await h.ensure("Bun global packages", {
    want: wanted,
    check: async ({ read }) => {
      const output = await read("bun pm ls -g")
      return parseGlobals(output, specByName)
    },
    fix: async ({ exec }, { unmet, extra }) => {
      const additions = Object.keys(unmet)
      const removals = Object.keys(extra)
      const quotedRemovals = toQuotedArgs(removals)
      const quotedAdditions = toQuotedArgs(additions)
      if (removals.length > 0) await exec(`bun remove -g ${quotedRemovals}`)
      if (additions.length === 0) return
      await exec(`bun add -g ${quotedAdditions}`)
      // Update after `bun add`, because it leaves a package alone when its installed version already matches the range.
      await exec(UPDATE_GLOBALS)
    },
  })

  // Update on every apply, because a dependency can have a new version when no listed package does.
  await h.run("Update bun global packages", { after: "always", command: UPDATE_GLOBALS })
  return packagesResult
}
