import { regex } from "arkregex"
import bun from "bun"

import { filterLines } from "#integrations/utils.ts"

// A package line of `bun pm ls -g`, like `├── pnpm@11.29.0` or `└── @scope/tool@1.2.0`.
// The header line, which names the global folder, never matches, because it has spaces after its first word.
// oxlint-disable-next-line unicorn/prefer-string-raw - arkregex infers no groups from `String.raw`
const PACKAGE_LINE = regex("^\\S+ (?<name>@?[^\\s@]+)@(?<version>\\S+)$", "v")

// The start of a line `bun update -g` prints for a package that moved, like `^ pnpm 11.29.0 -> 11.29.1`.
// Bun prints an up arrow in place of the `^` when `FORCE_COLOR` is set.
const MOVED_PACKAGE_MARK = /^[\^\u{2191}] /v

// A spec's package name, like `pnpm` in `pnpm@11` or `@scope/tool` in `@scope/tool@^1`.
const SPEC_NAME = regex("^(?<name>@?[^@]+)", "v")

/** Returns each spec by its package name, and throws when two specs name the same package. */
export const toSpecByName = (specs: readonly string[]): Map<string, string> => {
  const specByName = new Map<string, string>()
  for (const spec of specs) {
    const name = SPEC_NAME.exec(spec)?.groups.name ?? spec
    const listedSpec = specByName.get(name)
    if (listedSpec !== undefined)
      throw new Error(`'bunGlobals' lists the package '${name}' twice, as '${listedSpec}' and '${spec}'`)
    specByName.set(name, spec)
  }
  return specByName
}

/** Returns each installed global package's version from `bun pm ls -g`, keyed by its spec, or by its name without one. */
export const parseGlobals = (output: string, specByName: ReadonlyMap<string, string>): Record<string, string> => {
  // Strip color codes because bun colors each name and version when `FORCE_COLOR` is set.
  const lines = bun.stripANSI(output).split("\n")
  const entries = lines.flatMap((line) => {
    const installedPackage = PACKAGE_LINE.exec(line)?.groups
    if (installedPackage === undefined) return []
    const { name, version } = installedPackage
    return [[specByName.get(name) ?? name, version] as const]
  })
  return Object.fromEntries(entries)
}

/** Returns the lines of `bun update -g` for the packages that moved, without its version and timing lines. */
export const toMovedPackageLines = (output: string): string =>
  // Strip color codes because they come before the mark when `FORCE_COLOR` is set.
  filterLines(bun.stripANSI(output), MOVED_PACKAGE_MARK)
