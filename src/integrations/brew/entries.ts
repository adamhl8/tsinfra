import { regex } from "arkregex"
import { type } from "arktype"

/** The packages to keep installed, by Brewfile entry type. `brewPackages` removes any other. */
export interface BrewPackages {
  /** Taps, like `"user/tap"`. Each is trusted, because Homebrew loads formulae and casks only from a trusted tap. */
  taps?: string[]
  /** Formulae, like `"git"`, or `"user/tap/tool"` from a tap. */
  brews?: string[]
  /** Casks, like `"firefox"`. Only on macOS. */
  casks?: string[]
  /** App Store apps, as `{ name: id }`, like `{ Xcode: "497799835" }`. Only on macOS. */
  mas?: Record<string, string>
  /** Uv tools, like `"ruff"`. */
  uv?: string[]
}

/**
 * The names under each Brewfile entry type, like `{ brew: Set { "git" } }`. An App Store app is its label, like `Xcode
 * (497799835)`.
 */
export type BrewEntries = Record<string, Set<string>>

// The entry types `BrewPackages` lists, which the check always reports, even with nothing installed.
const ENTRY_TYPES = ["tap", "brew", "cask", "mas", "uv"] as const

// A Brewfile entry, like `brew "git"` or `mas "Xcode", id: 497799835`.
// oxlint-disable-next-line unicorn/prefer-string-raw - arkregex infers no groups from `String.raw`
const BREWFILE_ENTRY = regex('^(?<entryType>\\w+) "(?<name>[^"]+)"(?:, id: (?<id>\\d+))?', "v")

/**
 * The command that prints brew bundle's skip lists. It runs through `brew`, because `brew` loads them from `brew.env`
 * too.
 */
export const SKIP_LISTS_COMMAND = `brew ruby -e 'require "json"; puts JSON.generate(%w[tap brew cask mas].to_h { |type| [type, ENV.fetch("HOMEBREW_BUNDLE_#{type.upcase}_SKIP", "").split] })'`

export const skipListsSchema = type("string.json.parse").to({
  tap: "string[]",
  brew: "string[]",
  cask: "string[]",
  mas: "string[]",
})

type SkipLists = typeof skipListsSchema.infer

// Show an App Store app with its name, so the report names it, and its ID, so it's matched by ID.
const toAppLabel = (name: string, id: string) => `${name} (${id})`

/** Returns the Brewfile for `packages`, with each tap trusted. */
export const toBrewfile = (packages: BrewPackages): string => {
  const { taps = [], brews = [], casks = [], mas = {}, uv = [] } = packages
  const lines = [
    ...taps.map((tap) => `tap "${tap}", trusted: true`),
    ...brews.map((formula) => `brew "${formula}"`),
    ...casks.map((cask) => `cask "${cask}"`),
    ...Object.entries(mas).map(([name, id]) => `mas "${name}", id: ${id}`),
    ...uv.map((tool) => `uv "${tool}"`),
  ]
  return `${lines.join("\n")}\n`
}

/** Returns each wanted App Store app's label, by its ID. */
export const toAppLabels = (mas: Record<string, string>): Map<string, string> =>
  new Map(Object.entries(mas).map(([name, id]) => [id, toAppLabel(name, id)]))

/**
 * Returns the entries `packages` lists, with a set for every entry type, because cleanup removes what a type leaves
 * out.
 */
export const toWantedEntries = (packages: BrewPackages, appLabels: Map<string, string>): BrewEntries => {
  const { taps = [], brews = [], casks = [], uv = [] } = packages
  return {
    tap: new Set(taps),
    brew: new Set(brews),
    cask: new Set(casks),
    mas: new Set(appLabels.values()),
    uv: new Set(uv),
  }
}

/**
 * Returns the entries in `brew bundle dump` output, with a set for each type `BrewPackages` lists, and any other type
 * the dump has, like `vscode`, so the fix's cleanup removes it. A wanted App Store app gets its wanted label by its ID,
 * so a name that differs from the App Store's still matches.
 */
export const parseBrewfile = (brewfile: string, appLabels: Map<string, string>): BrewEntries => {
  const entries = new Map<string, Set<string>>(ENTRY_TYPES.map((entryType) => [entryType, new Set()]))
  for (const line of brewfile.split("\n")) {
    const entry = BREWFILE_ENTRY.exec(line)?.groups
    if (entry === undefined) continue
    const { entryType, name, id } = entry
    const item = id === undefined ? name : (appLabels.get(id) ?? toAppLabel(name, id))
    entries.set(entryType, (entries.get(entryType) ?? new Set()).add(item))
  }
  return Object.fromEntries(entries)
}

/** Returns the formulae in `brew autoremove --dry-run` output, which prints a `==>` header, then one per line. */
export const parseOrphans = (output: string): Set<string> =>
  new Set(output.split("\n").filter((line) => line !== "" && !line.startsWith("==>")))

/**
 * Returns the listed packages that brew bundle skips. An App Store app is skipped by its name or its ID, the way brew
 * bundle matches it.
 */
export const toSkippedEntries = (packages: BrewPackages, skipLists: SkipLists): BrewEntries => {
  const { taps = [], brews = [], casks = [], mas = {} } = packages
  const skippedApps = Object.entries(mas)
    .filter(([name, id]) => skipLists.mas.includes(name) || skipLists.mas.includes(id))
    .map(([name, id]) => toAppLabel(name, id))
  return {
    tap: new Set(taps.filter((tap) => skipLists.tap.includes(tap))),
    brew: new Set(brews.filter((formula) => skipLists.brew.includes(formula))),
    cask: new Set(casks.filter((cask) => skipLists.cask.includes(cask))),
    mas: new Set(skippedApps),
  }
}

/** Returns every entry in any of `entriesList`. */
export const unionEntries = (entriesList: BrewEntries[]): BrewEntries => {
  const union = new Map<string, Set<string>>()
  for (const [entryType, items] of entriesList.flatMap((entries) => Object.entries(entries)))
    union.set(entryType, (union.get(entryType) ?? new Set()).union(items))
  return Object.fromEntries(union)
}
