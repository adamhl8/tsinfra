import { describe, expect, it } from "bun:test"
import process from "node:process"

import { attempt, isErr, messageChain } from "ts-explicit-errors"

import {
  createSession,
  createSessionWithFacts,
  getConvergeStepRecords,
  getStepRecords,
} from "#core/__tests__/session.ts"
import { dockApps } from "#integrations/macos/dock/index.ts"

const TIMEOUT_MS = 30_000

// Only plan, because applying would change this Mac's own Dock.
const planDockApps = async (apps: string[]) => {
  const { host: h, hostRecord } = await createSession("plan")
  const result = await attempt(async () => dockApps(h, apps))
  if (isErr(result)) return { changed: undefined, got: undefined, message: messageChain(result) }

  const values = getConvergeStepRecords(hostRecord)[0]?.check?.comparison?.values
  const got = values?.kind === "list" ? values.got : undefined
  return { changed: result.changed, got, message: undefined }
}

const toMessage = async (apps: string[], platform: "darwin" | "linux") => {
  const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform })
  const result = await attempt(async () => dockApps(h, apps))
  return { message: isErr(result) ? result.message : undefined, stepRecords: getStepRecords(hostRecord) }
}

describe.skipIf(process.platform !== "darwin")("dockApps on this Mac", () => {
  it(
    "should plan no change for the Dock's own apps, and a change for them in another order",
    async () => {
      const { got: currentApps = [] } = await planDockApps([])
      const sameApps = await planDockApps(currentApps.map(String))
      const reversedApps = await planDockApps(currentApps.map(String).toReversed())

      expect(sameApps.changed).toBe(false)
      expect(reversedApps.changed).toBe(currentApps.length > 1)
    },
    TIMEOUT_MS,
  )

  it(
    "should fail the plan for an app that isn't installed",
    async () => {
      const { message } = await planDockApps(["/Applications/tsinfra-missing.app"])

      expect(message).toContain("'/Applications/tsinfra-missing.app' isn't an installed app")
    },
    TIMEOUT_MS,
  )
})

describe("dockApps", () => {
  it("should stop before any step on a host that isn't a Mac", async () => {
    expect(await toMessage(["/Applications/Zen.app"], "linux")).toStrictEqual({
      message: "'dockApps' needs a 'darwin' host, but this host is 'linux'",
      stepRecords: [],
    })
  })

  it("should stop before any step for a path that isn't an app, or an app listed twice", async () => {
    const notApp = await toMessage(["/Applications/Zen"], "darwin")
    const listedTwice = await toMessage(["/Applications/Zen.app", "/Applications/Zen.app"], "darwin")

    expect(notApp).toStrictEqual({
      message: "'/Applications/Zen' isn't a path to an app, because it doesn't end in '.app'",
      stepRecords: [],
    })
    expect(listedTwice).toStrictEqual({ message: "'/Applications/Zen.app' is listed twice", stepRecords: [] })
  })
})
