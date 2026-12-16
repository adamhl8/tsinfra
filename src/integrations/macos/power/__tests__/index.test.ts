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
import { powerSettings } from "#integrations/macos/power/index.ts"
import { parsePmset } from "#integrations/macos/power/pmset.ts"

const FAKE_PMSET = path.join(import.meta.dir, "fixtures/fake-pmset.sh")
const TIMEOUT_MS = 30_000

/** Settings lines the fake `pmset` starts with, by power source, in the form `pmset -g custom` prints them. */
type FakePmsetState = Partial<Record<"ac" | "battery", string>>

const toSettingLines = (values: Record<string, number>) =>
  `${Object.entries(values)
    .map(([key, value]) => ` ${key.padEnd(20)} ${String(value)}`)
    .join("\n")}\n Sleep On Power Button 1\n`

// Runs an apply through a fake `pmset`, and a fake `sudo` that logs each command it runs.
// The fake `sudo` skips `-n`, because tsinfra's `sudo` shell function adds it for passwordless sudo.
const applyWithFakePmset = async (stateDir: string, settings: Parameters<typeof powerSettings>[1]) => {
  const sudoLog = path.join(stateDir, "sudo.log")
  const { host: h, hostRecord } = await createFakeToolSession("apply", {
    pmset: `PMSET_STATE='${stateDir}' exec sh '${FAKE_PMSET}' "$@"`,
    sudo: `[ "$1" = -n ] && shift\necho "$*" >> '${sudoLog}'\nexec "$@"`,
  })
  const { changed } = await powerSettings(h, settings)
  const sudoLogFile = bun.file(sudoLog)
  const sudoCalls = (await sudoLogFile.exists()) ? (await sudoLogFile.text()).trim().split("\n") : []
  return { changed, hostRecord, sudoCalls }
}

const createFakePmsetState = async (state: FakePmsetState) => {
  const stateDir = await makeTempDir()
  await Promise.all(Object.entries(state).map(async ([source, lines]) => bun.write(path.join(stateDir, source), lines)))
  return stateDir
}

// Only the fake `pmset` runs here, because applying the real one would change this Mac.
describe.skipIf(process.platform !== "darwin")("powerSettings", () => {
  it(
    "should set each source's unmet settings with sudo pmset, and plan no change after",
    async () => {
      const stateDir = await createFakePmsetState({
        ac: toSettingLines({ displaysleep: 10, sleep: 0 }),
        battery: toSettingLines({ displaysleep: 5 }),
      })
      const settings = { ac: { displaysleep: 5, sleep: 0 }, battery: { displaysleep: 2 } }
      const firstApply = await applyWithFakePmset(stateDir, settings)
      const secondApply = await applyWithFakePmset(stateDir, settings)

      expect(firstApply).toMatchObject({
        changed: true,
        sudoCalls: ["pmset -c displaysleep 5", "pmset -b displaysleep 2"],
      })
      expect(secondApply.changed).toBe(false)
    },
    TIMEOUT_MS,
  )

  it(
    "should skip and log the settings this Mac doesn't report",
    async () => {
      const stateDir = await createFakePmsetState({ ac: toSettingLines({ displaysleep: 10 }) })
      const settings = { ac: { displaysleep: 10, nosuch: 1 }, battery: { sleep: 1 } }
      const { changed, hostRecord, sudoCalls } = await applyWithFakePmset(stateDir, settings)
      const hostLogs = hostRecord.entries.filter((entry) => entry.kind === "hostLog")

      expect(changed).toBe(false)
      expect(sudoCalls).toStrictEqual([])
      expect(hostLogs).toStrictEqual([
        {
          kind: "hostLog",
          logKind: "warn",
          text: "'nosuch' under 'ac' isn't a setting this Mac's pmset reports, so it isn't set",
        },
        {
          kind: "hostLog",
          logKind: "info",
          text: "This Mac has no 'battery' power source, so 'sleep' under it isn't set",
        },
      ])
    },
    TIMEOUT_MS,
  )

  it(
    "should plan no change for this Mac's own settings, and a change for another value",
    async () => {
      const { host: h } = await createSession("plan")
      const currentSettings = parsePmset(await h.read("pmset -g custom"))
      const displaysleep = currentSettings.ac?.["displaysleep"] ?? 0
      const sameResult = await powerSettings(h, { ac: { displaysleep } })
      const { host: otherHost } = await createSession("plan")
      const otherResult = await powerSettings(otherHost, { ac: { displaysleep: displaysleep + 1 } })

      expect([sameResult.changed, otherResult.changed]).toStrictEqual([false, true])
    },
    TIMEOUT_MS,
  )
})

describe("powerSettings on a host that isn't a Mac", () => {
  it("should stop before it runs anything", async () => {
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "linux" })
    const result = await attempt(async () => powerSettings(h, { ac: { sleep: 0 } }))

    expect(isErr(result) ? result.message : result).toBe(
      "'powerSettings' needs a 'darwin' host, but this host is 'linux'",
    )
    expect(getStepRecords(hostRecord)).toStrictEqual([])
  })
})
