// oxlint-disable unicorn/no-null - `null` is how a setting removes a key
import { describe, expect, it } from "bun:test"
import crypto from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import process from "node:process"

import bun, { $, Glob } from "bun"
import { attempt, isErr } from "ts-explicit-errors"

import {
  createSession,
  createSessionWithFacts,
  getConvergeStepRecords,
  getFailedCommandOutput,
  getStepRecords,
} from "#core/__tests__/session.ts"
import { getStepEntries } from "#core/recorder/records/step.ts"
import { writeFloat32 } from "#integrations/macos/defaults/__tests__/fixtures/write-float32.ts"
import type { MacosDefaults, PlainDefaults } from "#integrations/macos/defaults/index.ts"
import { data, macosDefaults } from "#integrations/macos/defaults/index.ts"
import { runJxa } from "#integrations/macos/jxa.ts"

const PREFERENCES = path.join(os.homedir(), "Library/Preferences")
const CONTAINERS = path.join(os.homedir(), "Library/Containers")
const TIMEOUT_MS = 30_000
const TRAILING_NEWLINE = /\n$/v

const toDefaults = (domain: string) =>
  ({
    [domain]: {
      flag: true,
      count: 2,
      ratio: 0.5,
      delay: 0.2,
      "Key With Space": "x",
      text: 'q"$\\\n⌘',
      list: ["b", "a"],
      blob: data("AAEC"),
      gone: null,
      dict: {
        keep: { nested: 1 },
        shortcut: { secureData: data("AAEC"), string: "⌘" },
        cleanup: { stale: null },
      },
    },
  }) satisfies PlainDefaults

const toCurrentHostDefaults = (domain: string) =>
  ({
    [domain]: { anyHost: 1 },
    currentHost: { [domain]: { "dotted.key.name": [{ src: 1, dst: 2 }] } },
  }) satisfies PlainDefaults

// Apply or plan `defaults` on a fresh host 'a', whose saved state the test preload keeps apart from other tests'.
const applyDefaults = async (defaults: PlainDefaults) => {
  const { host: h } = await createSession("apply")
  return macosDefaults(h, defaults)
}

const planDefaults = async (defaults: MacosDefaults) => {
  const { host: h, hostRecord } = await createSession("plan")
  const { changed } = await macosDefaults(h, defaults)
  return { changed, hostRecord }
}

// Runs a command on this Mac, the way `runJxa` expects a tool to.
const runLocal = async (command: string, options: { env?: Record<string, string> }) =>
  $`sh -c ${command}`.env({ ...process.env, ...options.env }).text()

const toContainerPreferences = (domain: string) => path.join(CONTAINERS, domain, "Data/Library/Preferences")

const deleteDomain = async (domain: string) => {
  await $`defaults delete ${domain}`.nothrow().quiet()
  await $`defaults -currentHost delete ${domain}`.nothrow().quiet()
  await $`defaults delete ${path.join(toContainerPreferences(domain), domain)}`.nothrow().quiet()
  const byHostFiles = await Array.fromAsync(new Glob(`ByHost/${domain}.*.plist`).scan(PREFERENCES))
  const files = [`${domain}.plist`, ...byHostFiles].map((file) => path.join(PREFERENCES, file))
  await Promise.all(files.map(async (file) => fs.rm(file, { force: true })))
  await fs.rm(path.join(CONTAINERS, domain), { recursive: true, force: true })
}

// Give each test its own domain because the tests run at the same time.
const withDomain = async (test: (domain: string, dir: string) => Promise<void>) => {
  const domain = `dev.tsinfra.defaults-test.${crypto.randomUUID()}`
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defaults-test-"))
  try {
    await test(domain, dir)
  } finally {
    await deleteDomain(domain)
    await fs.rm(dir, { recursive: true })
  }
}

// Read through `plutil` because `defaults read` prints data cut short and can't show a value's type.
// Take `source` as a domain or as a plist's path without `.plist`, because `defaults export` reads either.
const exportToPlutil = async (source: string, dir: string) => {
  const file = path.join(dir, "export.plist")
  await $`defaults export ${source} ${file}`.quiet()
  return async (...args: string[]) => (await $`plutil ${args} ${file}`.text()).replace(TRAILING_NEWLINE, "")
}

describe.skipIf(process.platform !== "darwin")("macosDefaults", () => {
  it(
    "should write every value type so defaults reads it back",
    async () =>
      withDomain(async (domain, dir) => {
        await applyDefaults(toDefaults(domain))
        const plutil = await exportToPlutil(domain, dir)

        expect(await plutil("-type", "flag")).toBe("bool")
        expect(await plutil("-type", "count")).toBe("integer")
        expect(await plutil("-type", "ratio")).toBe("float")
        expect(await plutil("-extract", "text", "raw")).toBe('q"$\\\n⌘')
        expect(await plutil("-extract", "blob", "raw")).toBe("AAEC")
        expect(await plutil("-extract", "dict.shortcut.secureData", "raw")).toBe("AAEC")
        expect(await plutil("-extract", "list", "json", "-o", "-")).toBe('["b","a"]')
        expect(await plutil("-extract", "Key With Space", "raw")).toBe("x")
      }),
    TIMEOUT_MS,
  )

  it(
    "should write the defaults under currentHost to the current host domain",
    async () =>
      withDomain(async (domain) => {
        await applyDefaults(toCurrentHostDefaults(domain))

        const currentHost = await $`defaults -currentHost read ${domain} dotted.key.name`.text()

        expect(currentHost).toContain("src = 1")
        expect(currentHost).toContain("dst = 2")
        expect((await $`defaults read ${domain} dotted.key.name`.nothrow().quiet()).exitCode).toBe(1)
        expect(await $`defaults read ${domain} anyHost`.text()).toBe("1\n")
        expect((await $`defaults -currentHost read ${domain} anyHost`.nothrow().quiet()).exitCode).toBe(1)
        expect((await planDefaults(toCurrentHostDefaults(domain))).changed).toBe(false)
      }),
    TIMEOUT_MS,
  )

  it(
    "should plan no change after an apply",
    async () =>
      withDomain(async (domain) => {
        await applyDefaults(toDefaults(domain))

        expect((await planDefaults(toDefaults(domain))).changed).toBe(false)
      }),
    TIMEOUT_MS,
  )

  it(
    "should plan a change for a listed value that drifted",
    async () =>
      withDomain(async (domain) => {
        await applyDefaults(toDefaults(domain))
        await $`defaults write ${domain} count -int 3`.quiet()

        expect((await planDefaults(toDefaults(domain))).changed).toBe(true)
      }),
    TIMEOUT_MS,
  )

  it(
    "should leave unlisted dict entries alone",
    async () =>
      withDomain(async (domain, dir) => {
        await $`defaults write ${domain} dict -dict extra -string kept`.quiet()
        await applyDefaults(toDefaults(domain))
        const plutil = await exportToPlutil(domain, dir)

        expect(await plutil("-extract", "dict.extra", "raw")).toBe("kept")

        await $`defaults write ${domain} dict -dict-add extra -string changed`.quiet()

        expect((await planDefaults(toDefaults(domain))).changed).toBe(false)
      }),
    TIMEOUT_MS,
  )

  it(
    "should leave an unlisted nested key alone, and fix a listed one",
    async () =>
      withDomain(async (domain, dir) => {
        await applyDefaults(toDefaults(domain))
        // Write the entry as plist XML because the old-style `{ nested = 1; }` form stores strings.
        const gained = "<dict><key>nested</key><integer>1</integer><key>added</key><integer>2</integer></dict>"
        await $`defaults write ${domain} dict -dict-add keep ${gained}`.quiet()

        expect((await planDefaults(toDefaults(domain))).changed).toBe(false)

        const drifted = "<dict><key>nested</key><integer>3</integer><key>added</key><integer>2</integer></dict>"
        await $`defaults write ${domain} dict -dict-add keep ${drifted}`.quiet()
        await applyDefaults(toDefaults(domain))
        const plutil = await exportToPlutil(domain, dir)

        expect(await plutil("-extract", "dict.keep.nested", "raw")).toBe("1")
        expect(await plutil("-extract", "dict.keep.added", "raw")).toBe("2")
      }),
    TIMEOUT_MS,
  )

  it(
    "should fix every listed nested key that drifts",
    async () =>
      withDomain(async (domain, dir) => {
        await applyDefaults(toDefaults(domain))
        await $`defaults write ${domain} dict -dict-add shortcut "{ secureData = <000102>; string = changed; }"`.quiet()
        await applyDefaults(toDefaults(domain))

        const plutil = await exportToPlutil(domain, dir)

        expect(await plutil("-extract", "dict.shortcut.secureData", "raw")).toBe("AAEC")
        expect(await plutil("-extract", "dict.shortcut.string", "raw")).toBe("⌘")
      }),
    TIMEOUT_MS,
  )

  it(
    "should remove the keys set to null",
    async () =>
      withDomain(async (domain, dir) => {
        await applyDefaults(toDefaults(domain))
        await $`defaults write ${domain} gone -string x`.quiet()
        await $`defaults write ${domain} dict -dict-add cleanup "{ stale = x; kept = y; }"`.quiet()

        expect((await planDefaults(toDefaults(domain))).changed).toBe(true)

        await applyDefaults(toDefaults(domain))
        const plutil = await exportToPlutil(domain, dir)

        expect(await plutil("-extract", "dict.cleanup", "json", "-o", "-")).toBe('{"kept":"y"}')
        expect((await $`defaults read ${domain} gone`.nothrow().quiet()).exitCode).toBe(1)
      }),
    TIMEOUT_MS,
  )

  it(
    "should not create a dict only to remove keys from it",
    async () =>
      withDomain(async (domain, dir) => {
        await applyDefaults(toDefaults(domain))
        const plutil = await exportToPlutil(domain, dir)

        expect(await plutil("-p")).not.toContain("cleanup")
      }),
    TIMEOUT_MS,
  )

  it(
    "should replace a value that isn't a dict with the listed entries",
    async () =>
      withDomain(async (domain, dir) => {
        await $`defaults write ${domain} dict -string oops`.quiet()
        await applyDefaults(toDefaults(domain))
        const plutil = await exportToPlutil(domain, dir)

        expect(await plutil("-type", "dict")).toBe("dictionary")
      }),
    TIMEOUT_MS,
  )

  it(
    "should match a 32-bit float to the value it was written as",
    async () =>
      withDomain(async (domain) => {
        await applyDefaults(toDefaults(domain))
        await runJxa(runLocal, writeFloat32, domain, "delay", 0.2)

        expect((await planDefaults(toDefaults(domain))).changed).toBe(false)
      }),
    TIMEOUT_MS,
  )

  it(
    "should write a sandboxed app's defaults to its container",
    async () =>
      withDomain(async (domain, dir) => {
        const containerPreferences = toContainerPreferences(domain)
        await fs.mkdir(containerPreferences, { recursive: true })
        await applyDefaults(toDefaults(domain))

        const plutil = await exportToPlutil(path.join(containerPreferences, domain), dir)

        expect(await plutil("-extract", "count", "raw")).toBe("2")
        expect(await bun.file(path.join(PREFERENCES, `${domain}.plist`)).exists()).toBe(false)
        expect((await planDefaults(toDefaults(domain))).changed).toBe(false)
      }),
    TIMEOUT_MS,
  )

  it(
    "should refuse current host defaults for a sandboxed app",
    async () =>
      withDomain(async (domain) => {
        await fs.mkdir(toContainerPreferences(domain), { recursive: true })
        const result = await attempt(async () => applyDefaults(toCurrentHostDefaults(domain)))

        expect(getFailedCommandOutput(result)?.stderr).toContain(
          `Current host defaults for sandboxed app '${domain}' aren't supported`,
        )
      }),
    TIMEOUT_MS,
  )

  it(
    "should log a warning about a key set only in the other host scope",
    async () =>
      withDomain(async (domain) => {
        await $`defaults -currentHost write ${domain} count -int 2`.quiet()
        const { hostRecord } = await planDefaults(toDefaults(domain))
        const [stepRecord] = getConvergeStepRecords(hostRecord)
        const stepLogs = stepRecord && getStepEntries(stepRecord).filter((entry) => entry.kind === "stepLog")

        expect(stepLogs).toContainEqual({
          kind: "stepLog",
          logKind: "warn",
          text: `'count' in '${domain}' is set only with -currentHost, so it probably belongs under currentHost`,
        })
      }),
    TIMEOUT_MS,
  )
})

// Only plan, because applying would change this Mac's own hotkeys.
describe.skipIf(process.platform !== "darwin")("macosDefaults' hotkeys", () => {
  it(
    "should want each hotkey by its ID, over the same raw hotkey",
    async () => {
      const { hostRecord } = await planDefaults({
        hotkeys: { switchToSpace16: { enabled: true, shortcut: ["control", "option", "shift", "command", " "] } },
        "com.apple.symbolichotkeys": {
          AppleSymbolicHotKeys: {
            "133": { enabled: "raw", value: { type: "raw", parameters: [1, 2, 3, 4] } },
            "99999": { enabled: "raw" },
          },
        },
      })
      const values = getConvergeStepRecords(hostRecord)[0]?.check?.comparison?.values
      const want = values?.kind === "record" ? values.want : undefined

      // The space bar is key code 49 on every layout.
      expect(want).toStrictEqual({
        "com.apple.symbolichotkeys": {
          AppleSymbolicHotKeys: {
            "133": { enabled: true, value: { type: "standard", parameters: [32, 49, 1_966_080] } },
            "99999": { enabled: "raw" },
          },
        },
      })
    },
    TIMEOUT_MS,
  )

  it(
    "should refuse a character that needs Shift on this Mac's layout",
    async () => {
      const hotkeys: MacosDefaults["hotkeys"] = { showSpotlightSearch: { enabled: true, shortcut: ["command", "A"] } }
      const result = await attempt(async () => planDefaults({ hotkeys }))

      expect(isErr(result) ? result.message : result).toBe(
        "No key types 'A' without Shift on this Mac, for shortcut 'command+A'",
      )
    },
    TIMEOUT_MS,
  )
})

describe("macosDefaults on any host", () => {
  it("should put a label in the step's name, and wait for the steps it needs", async () => {
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "darwin" })
    const defaults = { "com.example": { flag: true } }
    const app = await h.ensure("App", { want: "installed", check: "echo missing", fix: "true" })
    await macosDefaults(h, defaults, { needs: [app] })
    await macosDefaults(h, defaults, { label: "Example", needs: [app] })

    expect(getConvergeStepRecords(hostRecord)).toMatchObject([
      { name: "App", status: "changed" },
      { name: "macOS defaults", status: "waiting" },
      { name: "macOS defaults (Example)", status: "waiting" },
    ])
  })

  it("should leave an empty label out of the step's name", async () => {
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "darwin" })
    const app = await h.ensure("App", { want: "installed", check: "echo missing", fix: "true" })
    await macosDefaults(h, { "com.example": { flag: true } }, { label: "", needs: [app] })

    expect(getConvergeStepRecords(hostRecord).at(-1)?.name).toBe("macOS defaults")
  })
})

describe("macosDefaults on a host that isn't a Mac", () => {
  it("should stop before it runs anything", async () => {
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "linux" })
    const result = await attempt(async () => macosDefaults(h, { "com.example": { flag: true } }))

    expect(isErr(result) ? result.message : result).toBe(
      "'macosDefaults' needs a 'darwin' host, but this host is 'linux'",
    )
    expect(getStepRecords(hostRecord)).toStrictEqual([])
  })
})
