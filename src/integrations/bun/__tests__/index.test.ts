import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun from "bun"
import { attempt, isErr } from "ts-explicit-errors"

import { createFakeToolSession, createSession, getStepRecords } from "#core/__tests__/session.ts"
import { bunGlobals } from "#integrations/bun/index.ts"
import type { Mode } from "#mode.ts"

const FAKE_BUN = path.join(import.meta.dir, "fixtures/fake-bun.sh")
const TIMEOUT_MS = 30_000

// The commands the reads and the check run, which every apply repeats.
const READ_COMMANDS = ["info ", "pm ls -g"]

/** What the fake `bun` starts with, each as `name@version` or `spec version` lines. */
interface FakeBunState {
  installed: string[]
  registry: string[]
  updates?: string[]
}

const createFakeBunState = async (state: FakeBunState) => {
  const { installed, registry, updates = [] } = state
  const stateDir = await makeTempDir()
  const writeLines = async (name: string, lines: string[]) =>
    bun.write(path.join(stateDir, name), lines.map((line) => `${line}\n`).join(""))
  await Promise.all([
    writeLines("installed", installed),
    writeLines("registry", registry),
    writeLines("updates", updates),
  ])
  return stateDir
}

const readLines = async (stateDir: string, name: string) => {
  const text = await bun.file(path.join(stateDir, name)).text()
  return text.trim().split("\n")
}

/** Returns the calls that change something, leaving out the reads. */
const readChangeCalls = async (stateDir: string) => {
  const calls = await readLines(stateDir, "calls.log")
  return calls.filter((call) => !READ_COMMANDS.some((read) => call.startsWith(read)))
}

const runWithFakeBun = async (mode: Mode, stateDir: string, specs: string[]) => {
  const fakeBun = `BUN_STATE='${stateDir}' exec sh '${FAKE_BUN}' "$@"`
  const { host: h, hostRecord } = await createFakeToolSession(mode, { bun: fakeBun })
  const { changed } = await bunGlobals(h, specs)
  return { changed, hostRecord }
}

const REGISTRY = ["turbo 2.11.17", "pnpm@11 11.29.1", "@scope/tool 1.2.0"]

describe("bunGlobals", () => {
  it(
    "should install and upgrade what the specs list, remove the rest, and update on every apply",
    async () => {
      const installed = ["turbo@2.11.13", "left-pad@1.0.0"]
      const stateDir = await createFakeBunState({ installed, registry: REGISTRY })
      const { changed } = await runWithFakeBun("apply", stateDir, ["turbo", "pnpm@11", "@scope/tool"])

      expect(changed).toBe(true)
      expect(await readChangeCalls(stateDir)).toStrictEqual([
        "remove -g left-pad",
        "add -g turbo pnpm@11 @scope/tool",
        "update -g",
        "update -g",
      ])
      expect(new Set(await readLines(stateDir, "installed"))).toStrictEqual(
        new Set(["turbo@2.11.17", "pnpm@11.29.1", "@scope/tool@1.2.0"]),
      )
    },
    TIMEOUT_MS,
  )

  it(
    "should update a package bun add leaves alone, because its installed version matches the spec's range",
    async () => {
      const stateDir = await createFakeBunState({
        installed: ["pnpm@11.29.0"],
        registry: REGISTRY,
        updates: ["pnpm 11.29.1"],
      })
      const { changed } = await runWithFakeBun("apply", stateDir, ["pnpm@11"])

      expect(changed).toBe(true)
      expect(await readLines(stateDir, "installed")).toStrictEqual(["pnpm@11.29.1"])
    },
    TIMEOUT_MS,
  )

  it(
    "should only update when every package is current",
    async () => {
      const stateDir = await createFakeBunState({ installed: ["turbo@2.11.17"], registry: REGISTRY })
      const { changed } = await runWithFakeBun("apply", stateDir, ["turbo"])

      expect(changed).toBe(false)
      expect(await readChangeCalls(stateDir)).toStrictEqual(["update -g"])
    },
    TIMEOUT_MS,
  )

  it(
    "should read in plan and change nothing",
    async () => {
      const stateDir = await createFakeBunState({ installed: ["left-pad@1.0.0"], registry: REGISTRY })
      const { changed } = await runWithFakeBun("plan", stateDir, ["turbo"])

      expect(changed).toBe(true)
      expect(await readLines(stateDir, "calls.log")).toStrictEqual(["info turbo version", "pm ls -g"])
    },
    TIMEOUT_MS,
  )

  it("should stop before any step when two specs name the same package", async () => {
    const { host: h, hostRecord } = await createSession("plan")
    const result = await attempt(async () => bunGlobals(h, ["pnpm", "pnpm@11"]))

    expect(isErr(result) ? result.message : result).toBe(
      "'bunGlobals' lists the package 'pnpm' twice, as 'pnpm' and 'pnpm@11'",
    )
    expect(getStepRecords(hostRecord)).toStrictEqual([])
  })
})
