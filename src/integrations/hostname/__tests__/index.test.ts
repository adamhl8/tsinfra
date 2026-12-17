import { describe, expect, it } from "bun:test"
import path from "node:path"
import process from "node:process"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import { attempt, isErr } from "ts-explicit-errors"

import {
  createFakeToolSession,
  createSession,
  createSessionWithFacts,
  getStepRecords,
} from "#core/__tests__/session.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { Platform } from "#index.ts"
import type { HostnameOptions } from "#integrations/hostname/index.ts"
import { hostname } from "#integrations/hostname/index.ts"
import type { Mode } from "#mode.ts"

const FAKE_HOSTNAMECTL = path.join(import.meta.dir, "fixtures/fake-hostnamectl.sh")
const TIMEOUT_MS = 30_000

/** What a test runs `hostname` with on a fake Linux host. */
interface FakeLinuxRun {
  mode: Mode
  /** The names the fake `hostnamectl` starts with, by its key. */
  names: Partial<Record<"static" | "pretty", string>>
  /** Whether the fake `getent` resolves every name. */
  isNameResolved: boolean
  name: string
  options?: HostnameOptions
}

// Runs `hostname` through a fake `hostnamectl`, a fake `getent`, and a fake `sudo` that logs each command it runs.
// The fake `sudo` skips `-n`, because tsinfra's `sudo` shell function adds it for passwordless sudo.
const runOnFakeLinux = async (stateDir: string, fakeLinuxRun: FakeLinuxRun) => {
  const { mode, names, isNameResolved, name, options } = fakeLinuxRun
  await Promise.all(
    Object.entries(names).map(async ([key, value]) => bun.write(path.join(stateDir, key), `${value}\n`)),
  )
  const sudoLog = path.join(stateDir, "sudo.log")
  const { host: h, hostRecord } = await createFakeToolSession(mode, {
    hostnamectl: `HOSTNAMECTL_STATE='${stateDir}' exec sh '${FAKE_HOSTNAMECTL}' "$@"`,
    getent: isNameResolved ? "exit 0" : "exit 2",
    sudo: `[ "$1" = -n ] && shift\necho "$*" >> '${sudoLog}'\nexec "$@"`,
  })
  const { changed } = await hostname(h, name, options)
  const sudoLogFile = bun.file(sudoLog)
  const sudoCalls = (await sudoLogFile.exists()) ? (await sudoLogFile.text()).trim().split("\n") : []
  const statuses = getFinishedStepRecords(hostRecord).map(({ name: stepName, status }) => [stepName, status])
  return { changed, statuses, sudoCalls }
}

const readFakeName = async (stateDir: string, key: string) => bun.file(path.join(stateDir, key)).text()

// Only on Linux, because preparation reads the platform before the fake tools go on `PATH`.
describe.skipIf(process.platform !== "linux")("hostname on Linux", () => {
  it(
    "should set the static and pretty names with sudo hostnamectl, and plan no change after",
    async () => {
      const stateDir = await makeTempDir()
      const options = { displayName: `Alice's "Sonarr" box` }
      const fakeLinuxRun = { names: { static: "old" }, isNameResolved: true, name: "sonarr", options }
      const firstApply = await runOnFakeLinux(stateDir, { mode: "apply", ...fakeLinuxRun })
      const secondApply = await runOnFakeLinux(stateDir, { mode: "apply", ...fakeLinuxRun, names: {} })

      expect(firstApply).toMatchObject({
        changed: true,
        sudoCalls: ["hostnamectl --static hostname sonarr", `hostnamectl --pretty hostname Alice's "Sonarr" box`],
      })
      expect(await readFakeName(stateDir, "pretty")).toBe(`Alice's "Sonarr" box\n`)
      expect(secondApply.changed).toBe(false)
    },
    TIMEOUT_MS,
  )

  it(
    "should leave the pretty name alone without a display name",
    async () => {
      const stateDir = await makeTempDir()
      const fakeLinuxRun = { names: { static: "old", pretty: "Old Box" }, isNameResolved: true, name: "sonarr" }
      const { sudoCalls } = await runOnFakeLinux(stateDir, { mode: "apply", ...fakeLinuxRun })

      expect(sudoCalls).toStrictEqual(["hostnamectl --static hostname sonarr"])
      expect(await readFakeName(stateDir, "pretty")).toBe("Old Box\n")
    },
    TIMEOUT_MS,
  )

  it(
    "should plan the resolve step as waiting on a rename, and as a change once the name is set",
    async () => {
      const fakeLinuxRun = { mode: "plan", isNameResolved: false, name: "sonarr" } as const
      const renamePlan = await runOnFakeLinux(await makeTempDir(), { ...fakeLinuxRun, names: { static: "old" } })
      const resolvePlan = await runOnFakeLinux(await makeTempDir(), { ...fakeLinuxRun, names: { static: "sonarr" } })

      expect(renamePlan.statuses).toStrictEqual([
        ["Hostname", "changed"],
        ["Hostname resolves", "waiting"],
      ])
      expect(resolvePlan.statuses).toStrictEqual([
        ["Hostname", "unchanged"],
        ["Hostname resolves", "changed"],
      ])
    },
    TIMEOUT_MS,
  )
})

const planOnThisMac = async (name: string, options?: HostnameOptions) => {
  const { host: h } = await createSession("plan")
  const { changed } = await hostname(h, name, options)
  return changed
}

// Returns this Mac's name `key`, or undefined when it isn't set, because `scutil --get` exits 1 for it.
const readScutilName = async (key: string) => {
  const { host: h } = await createSession("plan")
  const { exitCode, stdout } = await h.inspect(`scutil --get ${key}`)
  return exitCode === 0 ? stdout : undefined
}

describe.skipIf(process.platform !== "darwin")("hostname on this Mac", () => {
  it(
    "should plan no change for this Mac's own names, and a change for another name",
    async () => {
      const hostName = await readScutilName("HostName")
      const localHostName = (await readScutilName("LocalHostName")) ?? ""
      const computerName = (await readScutilName("ComputerName")) ?? ""
      const isSameChanged = await planOnThisMac(localHostName, { displayName: computerName })
      const isOtherChanged = await planOnThisMac("tsinfra-other-name", { displayName: computerName })

      // Expect a change on a Mac with another `HostName`, or none, because `name` sets it too.
      expect(isSameChanged).toBe(hostName !== localHostName)
      expect(isOtherChanged).toBe(true)
    },
    TIMEOUT_MS,
  )
})

describe("hostname", () => {
  it("should stop before any step on a host that's neither a Mac nor Linux", async () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion - stands in for a platform tsinfra has no name for
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "freebsd" as Platform })
    const result = await attempt(async () => hostname(h, "sonarr"))

    expect(isErr(result) ? result.message : result).toBe(
      "'hostname' needs a 'darwin' or 'linux' host, but this host is 'freebsd'",
    )
    expect(getStepRecords(hostRecord)).toStrictEqual([])
  })

  it("should refuse a name that isn't one DNS label, before any step", async () => {
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "linux" })
    const result = await attempt(async () => hostname(h, "sonarr.lan"))

    expect(isErr(result) ? result.message : result).toBe(
      "'hostname' takes a name of letters, digits, and hyphens, up to 63 characters, that doesn't start or end with a hyphen, but got 'sonarr.lan'",
    )
    expect(getStepRecords(hostRecord)).toStrictEqual([])
  })

  it("should refuse an empty display name", async () => {
    const { host: h } = await createSessionWithFacts("plan", { platform: "linux" })
    const result = await attempt(async () => hostname(h, "sonarr", { displayName: "" }))

    expect(isErr(result) ? result.message : result).toBe("'hostname' takes a 'displayName' that isn't empty")
  })
})
