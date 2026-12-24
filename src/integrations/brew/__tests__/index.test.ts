import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import { mapValues } from "remeda"
import { attempt, isErr } from "ts-explicit-errors"

import {
  createFakeToolSession,
  createSession,
  createSessionWithFacts,
  getConvergeStepRecords,
  getStepRecords,
} from "#core/__tests__/session.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import type { BrewOptions, BrewPackages } from "#integrations/brew/index.ts"
import { brewPackages } from "#integrations/brew/index.ts"
import { upgradeBrewPackages } from "#integrations/brew/upgrade.ts"
import type { Mode } from "#mode.ts"

const FAKE_BREW = path.join(import.meta.dir, "fixtures/fake-brew.sh")
const TIMEOUT_MS = 30_000

// A formula's line in `brew bundle dump` output, like `brew "git"`.
const FORMULA_LINE = /^brew "(?<name>[^"]+)"/mv

// The commands the checks and the reads before them run, which every apply repeats.
const READ_COMMANDS = ["bundle dump ", "autoremove --dry-run", "ruby -e ", "outdated ", "info ", "update "]

/** What the fake `brew` starts with: what's installed, as `brew bundle dump` prints it, and its orphans. */
interface FakeBrewState {
  installed: string[]
  orphans?: string[]
  skipLists?: Record<string, string[]>
  /** What `brew outdated --json=v2` prints. */
  outdated?: unknown
  /** What `brew info --json=v2 --installed` prints, before an upgrade and after it. */
  info?: { before: unknown; after: unknown }
  /** The formulae an upgrade leaves unused. */
  orphansAfterUpgrade?: string[]
  /** How much `brew cleanup` frees, like `339.8MB`. */
  freed?: string
}

const createFakeBrewState = async (state: FakeBrewState) => {
  const { installed, orphans = [], skipLists, outdated, info, orphansAfterUpgrade = [], freed } = state
  const stateDir = await makeTempDir()
  const writeJson = async (name: string, value: unknown) => bun.write(path.join(stateDir, name), JSON.stringify(value))
  const writeLines = async (name: string, lines: string[]) =>
    bun.write(path.join(stateDir, name), lines.map((line) => `${line}\n`).join(""))
  await Promise.all([
    writeLines("installed", installed),
    writeLines("orphans", orphans),
    writeLines("orphans-after-upgrade", orphansAfterUpgrade),
  ])
  if (freed !== undefined) await bun.write(path.join(stateDir, "freed"), freed)
  if (skipLists !== undefined) await writeJson("skip-lists.json", skipLists)
  if (outdated !== undefined) await writeJson("outdated.json", outdated)
  if (info !== undefined)
    await Promise.all([writeJson("info.json", info.before), writeJson("info-after-upgrade.json", info.after)])
  return stateDir
}

const readStateFile = async (stateDir: string, name: string) => bun.file(path.join(stateDir, name)).text()

const readLines = async (stateDir: string, name: string) => {
  const text = await readStateFile(stateDir, name)
  return text.trim().split("\n")
}

/** Returns the calls since the last `clearCalls` that change something, leaving out the check's reads. */
const readChangeCalls = async (stateDir: string) => {
  const calls = await readLines(stateDir, "calls.log")
  return calls.filter((call) => !READ_COMMANDS.some((read) => call.startsWith(read)))
}

const clearCalls = async (stateDir: string) => bun.write(path.join(stateDir, "calls.log"), "")

const runWithFakeBrew = async (mode: Mode, stateDir: string, packages: BrewPackages, options?: BrewOptions) => {
  const fakeBrew = `BREW_STATE='${stateDir}' exec sh '${FAKE_BREW}' "$@"`
  const { host: h, hostRecord } = await createFakeToolSession(mode, { brew: fakeBrew })
  const { changed } = await brewPackages(h, packages, options)
  return { changed, hostRecord }
}

const applyWithFakeBrew = async (stateDir: string, packages: BrewPackages, options?: BrewOptions) =>
  runWithFakeBrew("apply", stateDir, packages, options)

/** Returns the output of each run a host recorded, in order. */
const getRunOutputs = (hostRecord: HostRecord) =>
  getStepRecords(hostRecord).flatMap((stepRecord) => (stepRecord.kind === "run" ? [stepRecord.output] : []))

// A formula with two kegs, a pinned one, a cask, and a `version :latest` cask, which `--greedy` lists.
const OUTDATED = {
  formulae: [
    { name: "git", current_version: "2.52.0", pinned: false },
    { name: "jq", current_version: "1.8.0", pinned: true },
  ],
  casks: [
    { name: "firefox", current_version: "140.0" },
    { name: "zed", current_version: "latest" },
  ],
}

const toInfo = (gitVersion: string, firefoxVersion: string) => ({
  formulae: [
    { full_name: "git", installed: [{ version: "2.40.0" }, { version: gitVersion }] },
    { full_name: "jq", installed: [{ version: "1.7.1" }] },
  ],
  casks: [
    { token: "firefox", installed: firefoxVersion },
    { token: "zed", installed: "latest" },
  ],
})

const INSTALLED_GIT_AND_JQ = ['brew "git"', 'brew "jq"']

/** Returns the package names under each key of an upgrade step's versions, like `{ brew: ["git"], cask: [] }`. */
const toNames = (versions: Record<string, unknown>) =>
  mapValues(versions, (packageVersions) => Object.keys(packageVersions ?? {}))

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
      // The runs had nothing to remove, because the fix's cleanup already removed the orphan.
      expect(getRunOutputs(firstApply.hostRecord)).toStrictEqual([undefined, undefined])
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
    "should keep brew from updating or cleaning up by itself, and the install from upgrading, and pass --force",
    async () => {
      const stateDir = await createFakeBrewState({ installed: [] })
      await applyWithFakeBrew(stateDir, { brews: ["git"] }, { force: true })

      expect(await readChangeCalls(stateDir)).toContain("bundle install --force --file=-")
      expect(new Set(await readLines(stateDir, "env.log"))).toStrictEqual(new Set(["AUTO_UPDATE=1 INSTALL_CLEANUP=1"]))
      expect(await readStateFile(stateDir, "install.env")).toBe("HOMEBREW_BUNDLE_NO_UPGRADE=1\n")
    },
    TIMEOUT_MS,
  )

  it(
    "should upgrade what's outdated but pinned formulae and :latest casks, planned from the installed versions",
    async () => {
      const info = { before: toInfo("2.51.0", "139.0"), after: toInfo("2.52.0", "140.0") }
      const stateDir = await createFakeBrewState({ installed: INSTALLED_GIT_AND_JQ, outdated: OUTDATED, info })
      const packages = { brews: ["git", "jq"] }
      const firstApply = await applyWithFakeBrew(stateDir, packages, { upgrade: true })
      const firstCalls = await readChangeCalls(stateDir)
      const upgradeRecord = getConvergeStepRecords(firstApply.hostRecord).find(
        ({ name }) => name === "Upgrade brew packages",
      )
      await clearCalls(stateDir)
      const secondApply = await applyWithFakeBrew(stateDir, packages, { upgrade: true })

      // The result is the install step's, which has nothing to install.
      expect(firstApply.changed).toBe(false)
      expect(firstCalls).toStrictEqual(["upgrade", "autoremove", "cleanup --prune=all --scrub"])
      expect(upgradeRecord?.check?.comparison?.values).toMatchObject({
        got: { brew: { git: "2.51.0" }, cask: { firefox: "139.0" } },
        want: { brew: { git: "2.52.0" }, cask: { firefox: "140.0" } },
      })
      expect(secondApply.changed).toBe(false)
      expect(await readChangeCalls(stateDir)).toStrictEqual([])
    },
    TIMEOUT_MS,
  )

  it(
    "should show only the formulae an upgrade left unused, and how much space the cleanup freed",
    async () => {
      const stateDir = await createFakeBrewState({
        installed: INSTALLED_GIT_AND_JQ,
        outdated: OUTDATED,
        info: { before: toInfo("2.51.0", "139.0"), after: toInfo("2.52.0", "140.0") },
        orphansAfterUpgrade: ["libfoo", "libbar"],
        freed: "339.8MB",
      })
      const { hostRecord } = await applyWithFakeBrew(stateDir, { brews: ["git", "jq"] }, { upgrade: true })

      expect(getRunOutputs(hostRecord)).toStrictEqual([
        "Uninstalling /opt/homebrew/Cellar/libfoo/2.0... (5 files, 318.7KB)\nUninstalling /opt/homebrew/Cellar/libbar/2.0... (5 files, 318.7KB)",
        "==> This operation has freed approximately 339.8MB of disk space.",
      ])
    },
    TIMEOUT_MS,
  )

  it(
    "should list and upgrade casks that update themselves with greedy",
    async () => {
      const info = { before: toInfo("2.51.0", "139.0"), after: toInfo("2.52.0", "140.0") }
      const stateDir = await createFakeBrewState({ installed: INSTALLED_GIT_AND_JQ, outdated: OUTDATED, info })
      await applyWithFakeBrew(stateDir, { brews: ["git", "jq"] }, { upgrade: true, greedy: true })

      expect(await readLines(stateDir, "calls.log")).toContain("outdated --json=v2 --greedy")
      expect(await readChangeCalls(stateDir)).toContain("upgrade --greedy")
    },
    TIMEOUT_MS,
  )

  it(
    "should update brew by default in plan, before reading what's installed, and change nothing",
    async () => {
      const stateDir = await createFakeBrewState({ installed: [] })
      await runWithFakeBrew("plan", stateDir, { brews: ["git"] })
      const calls = await readLines(stateDir, "calls.log")

      expect(calls.slice(0, 2)).toStrictEqual(["update --force", "bundle dump --file=-"])
      expect(await readChangeCalls(stateDir)).toStrictEqual([])
    },
    TIMEOUT_MS,
  )

  it(
    "should not update brew with updateBrew off",
    async () => {
      const stateDir = await createFakeBrewState({ installed: [] })
      await runWithFakeBrew("plan", stateDir, { brews: ["git"] }, { updateBrew: false })

      expect(await readLines(stateDir, "calls.log")).not.toContain("update --force")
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
      // Turn off `updateBrew` because `brew update` reaches Homebrew's servers.
      await brewPackages(h, { brews: [formula] }, { updateBrew: false })
      const values = getConvergeStepRecords(hostRecord)[0]?.check?.comparison?.values
      const unmet = values?.kind === "record" ? values.unmet : undefined

      expect(formula).not.toBe("")
      expect(unmet).not.toHaveProperty("brew")
    },
    TIMEOUT_MS,
  )

  it(
    "should find each outdated package's installed version, by the name brew outdated gives",
    async () => {
      const { host: h, hostRecord } = await createSession("plan")
      // Call the upgrade step without `brewPackages`, because its install step would make it wait on this machine.
      const brewEnv = { env: { HOMEBREW_NO_AUTO_UPDATE: "1" }, secretEnv: {} }
      await upgradeBrewPackages(h, { needs: [], greedy: true, brewEnv })
      const values = getConvergeStepRecords(hostRecord)[0]?.check?.comparison?.values
      const [got, want] = values?.kind === "record" ? [values.got, values.want] : [{}, {}]

      expect(Object.keys(want)).toStrictEqual(["brew", "cask"])
      expect(toNames(got)).toStrictEqual(toNames(want))
    },
    TIMEOUT_MS,
  )
})
