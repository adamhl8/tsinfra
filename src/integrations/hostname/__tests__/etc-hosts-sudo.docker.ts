import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"

import { createFakeToolSession } from "#core/__tests__/session.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import { hostname } from "#integrations/hostname/index.ts"
import type { Mode } from "#mode.ts"

const NAME = "tsinfra-hostname-test"
const FAKE_HOSTNAMECTL = path.join(import.meta.dir, "fixtures/fake-hostnamectl.sh")

describe("hostname on a Linux host that can't resolve its name", () => {
  it("should map the name in the /etc/hosts Docker mounts, with real sudo, and plan no change after", async () => {
    // Start with the name already set, because real `sudo` resets `PATH`, so `sudo hostnamectl` can't find the fake one.
    const stateDir = await makeTempDir()
    await bun.write(path.join(stateDir, "static"), `${NAME}\n`)
    const tools = { hostnamectl: `HOSTNAMECTL_STATE='${stateDir}' exec sh '${FAKE_HOSTNAMECTL}' "$@"` }
    const runHostname = async (mode: Mode) => {
      const { host: h, hostRecord } = await createFakeToolSession(mode, tools)
      await hostname(h, NAME)
      return getFinishedStepRecords(hostRecord).map(({ name, status }) => [name, status])
    }
    const applyStatuses = await runHostname("apply")
    const planStatuses = await runHostname("plan")
    const etcHosts = await bun.file("/etc/hosts").text()

    expect(applyStatuses).toStrictEqual([
      ["Hostname", "unchanged"],
      ["Hostname resolves", "changed"],
    ])
    expect(planStatuses).toStrictEqual([
      ["Hostname", "unchanged"],
      ["Hostname resolves", "unchanged"],
    ])
    expect(etcHosts).toContain(`\n127.0.1.1\t${NAME}\n`)
    expect(etcHosts).toContain("localhost")
  })
})
