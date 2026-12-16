import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import { attempt, isErr } from "ts-explicit-errors"

import {
  createFakeToolSession,
  createSession,
  createSessionWithFacts,
  getConvergeStepRecords,
  getStepRecords,
} from "#core/__tests__/session.ts"
import type { BrewOptions, BrewPackages } from "#integrations/brew/index.ts"
import { brewPackages } from "#integrations/brew/index.ts"

const FAKE_BREW = path.join(import.meta.dir, "fixtures/fake-brew.sh")
const TIMEOUT_MS = 30_000

// A formula's line in `brew bundle dump` output, like `brew "git"`.
const FORMULA_LINE = /^brew "(?<name>[^"]+)"/mv

// The commands the check runs, which every apply repeats.
const READ_COMMANDS = ["bundle dump ", "autoremove --dry-run", "ruby -e "]

/** What the fake `brew` starts with: what's installed, as `brew bundle dump` prints it, and its orphans. */
interface FakeBrewState {
  installed: string[]
  orphans?: string[]
  skipLists?: Record<string, string[]>
}

const createFakeBrewState = async (state: FakeBrewState) => {
  const { installed, orphans = [], skipLists } = state
  const stateDir = await makeTempDir()
  await bun.write(path.join(stateDir, "installed"), installed.map((line) => `${line}\n`).join(""))
  await bun.write(path.join(stateDir, "orphans"), orphans.map((line) => `${line}\n`).join(""))
  if (skipLists !== undefined) await bun.write(path.join(stateDir, "skip-lists.json"), JSON.stringify(skipLists))
  return stateDir
}

const readStateFile = async (stateDir: string, name: string) => bun.file(path.join(stateDir, name)).text()

const readLines = async (stateDir: string, name: string) => (await readStateFile(stateDir, name)).trim().split("\n")

/** Returns the calls since the last `clearCalls` that change something, leaving out the check's reads. */
const readChangeCalls = async (stateDir: string) =>
  (await readLines(stateDir, "calls.log")).filter((call) => !READ_COMMANDS.some((read) => call.startsWith(read)))

const clearCalls = async (stateDir: string) => bun.write(path.join(stateDir, "calls.log"), "")

const applyWithFakeBrew = async (stateDir: string, packages: BrewPackages, options?: BrewOptions) => {
  const fakeBrew = `BREW_STATE='${stateDir}' exec sh '${FAKE_BREW}' "$@"`
  const { host: h } = await createFakeToolSession("apply", { brew: fakeBrew })
  return brewPackages(h, packages, options)
}

describe("brewPackages", () => {
  it(
    "should install what's missing, remove the rest, clean up, and change nothing on the next apply",
    async () => {
      const stateDir = await createFakeBrewState({
        installed: ['tap "old/tap", trusted: true', 'brew "jq"', 'brew "wget"', 'vscode "ms-python.python"'],
        orphans: ["libfoo"],
      })
      const packages = { taps: ["user/tap"], brews: ["jq", "git"], uv: ["ruff"] }
      const firstApply = await applyWithFakeBrew(stateDir, packages)
      const firstCalls = await readChangeCalls(stateDir)
      await clearCalls(stateDir)
      const secondApply = await applyWithFakeBrew(stateDir, packages)

      expect(firstApply.changed).toBe(true)
      expect(firstCalls).toStrictEqual([
        "bundle install --file=-",
        "tab --no-installed-on-request wget libfoo",
        "bundle cleanup --force --file=-",
        "autoremove",
        "cleanup --prune=all --scrub",
      ])
      expect(await readStateFile(stateDir, "install.brewfile")).toBe(
        'tap "user/tap", trusted: true\nbrew "jq"\nbrew "git"\nuv "ruff"\n',
      )
      expect(secondApply.changed).toBe(false)
      expect(await readChangeCalls(stateDir)).toStrictEqual([])
    },
    TIMEOUT_MS,
  )

  it(
    "should clean up without installing when only an entry type the packages can't list is extra",
    async () => {
      const stateDir = await createFakeBrewState({ installed: ['brew "git"', 'vscode "ms-python.python"'] })
      const { changed } = await applyWithFakeBrew(stateDir, { brews: ["git"] })

      expect(changed).toBe(true)
      expect(await readChangeCalls(stateDir)).toStrictEqual([
        "bundle cleanup --force --file=-",
        "autoremove",
        "cleanup --prune=all --scrub",
      ])
    },
    TIMEOUT_MS,
  )

  it(
    "should count a package brew bundle skips as installed",
    async () => {
      const skipLists = { tap: [], brew: ["git"], cask: [], mas: [] }
      const stateDir = await createFakeBrewState({ installed: ['brew "jq"'], skipLists })
      const { changed } = await applyWithFakeBrew(stateDir, { brews: ["jq", "git"] })

      expect(changed).toBe(false)
      expect(await readChangeCalls(stateDir)).toStrictEqual([])
    },
    TIMEOUT_MS,
  )

  it(
    "should keep brew from updating itself on every command, and the install from upgrading, and pass --force",
    async () => {
      const stateDir = await createFakeBrewState({ installed: [] })
      await applyWithFakeBrew(stateDir, { brews: ["git"] }, { force: true })

      expect(await readChangeCalls(stateDir)).toContain("bundle install --force --file=-")
      expect(new Set(await readLines(stateDir, "auto-update.log"))).toStrictEqual(new Set(["1"]))
      expect(await readStateFile(stateDir, "install.env")).toBe("HOMEBREW_BUNDLE_NO_UPGRADE=1\n")
    },
    TIMEOUT_MS,
  )

  it("should stop before any step when it lists casks or App Store apps on a host that isn't a Mac", async () => {
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "linux" })
    const packages = { brews: ["git"], casks: ["firefox"], mas: { Xcode: "497799835" } }
    const result = await attempt(async () => brewPackages(h, packages))

    expect(isErr(result) ? result.message : result).toBe(
      "'brewPackages' can install casks and App Store apps only on a 'darwin' host, but this host is 'linux', and the script lists 'firefox', 'Xcode'",
    )
    expect(getStepRecords(hostRecord)).toStrictEqual([])
  })
})

// Only a plan runs against the real brew, because an apply would change what's installed on this machine.
describe.skipIf(bun.which("brew") === null)("brewPackages with the real brew", () => {
  it(
    "should plan nothing to install for a formula that's installed",
    async () => {
      const { host: h, hostRecord } = await createSession("plan")
      const dump = await h.read("brew bundle dump --file=-")
      const formula = FORMULA_LINE.exec(dump)?.groups?.["name"] ?? ""
      await brewPackages(h, { brews: [formula] })
      const values = getConvergeStepRecords(hostRecord)[0]?.check?.comparison?.values
      const unmet = values?.kind === "record" ? values.unmet : undefined

      expect(formula).not.toBe("")
      expect(unmet).not.toHaveProperty("brew")
    },
    TIMEOUT_MS,
  )
})
