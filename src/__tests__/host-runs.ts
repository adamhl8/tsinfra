import { symlink } from "node:fs/promises"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"

import { loadHostDefinition, prepareAndRunHost, throwBoom } from "#core/__tests__/session.ts"
import type { HostFunction } from "#core/hosts/host.ts"
import { host } from "#core/hosts/host.ts"
import type { Host } from "#core/session.ts"
import type { EnsureOptions } from "#core/session/handlers/ensure/options.ts"
import type { Mode } from "#mode.ts"
import { toHostBlock } from "#report/host-block.ts"

export const runNamedHost = async (name: string, fn: HostFunction, mode: Mode) =>
  prepareAndRunHost(loadHostDefinition(host({ name, target: "@local" }, fn)), mode)

export const runOnce = async (h: Host) => {
  await h.run("Prune", { after: "always", command: "true" })
}

export const failRead = async (h: Host) => {
  await h.read("exit 1")
}

export const changeOnce = async (h: Host) => {
  await h.ensure("Pending", { want: true, check: "false", fix: "true" })
}

/** Makes a link to a path that doesn't exist, in a new temp directory. */
export const createBrokenLink = async () => {
  const directory = await makeTempDir()
  const linkPath = path.join(directory, "link")
  const target = path.join(directory, "missing")
  await symlink(target, linkPath)
  return { directory, linkPath, target }
}

/**
 * Runs a host in `apply`, then runs the same loaded host again in `mode`, and returns the second run's record. `fn`
 * gets whether it's the first apply, so it can fail there and leave its changes open.
 */
export const runAfterApply = async (fn: (h: Host, isFirstApply: boolean) => Promise<void>, mode: Mode) => {
  let isFirstApply = true
  const loadedHost = loadHostDefinition(host({ name: "a", target: "@local" }, async (h) => fn(h, isFirstApply)))

  await prepareAndRunHost(loadedHost, "apply")
  isFirstApply = false
  return prepareAndRunHost(loadedHost, mode)
}

/** Returns an `ensure` that makes a marker file, so it changes the first time it runs on a host. */
export const createMarker = async (): Promise<EnsureOptions<boolean>> => {
  const markerPath = path.join(await makeTempDir(), "made")
  return { want: true, check: `test -f '${markerPath}'`, fix: `touch '${markerPath}'` }
}

/** Runs a host whose first apply changes `Make marker` and fails before the run after it, then runs it again in `mode`. */
export const resumeAfterFailedApply = async (mode: Mode, restartCommand = "true") => {
  const marker = await createMarker()
  return runAfterApply(async (h, isFirstApply) => {
    const madeMarker = await h.ensure("Make marker", marker)
    if (isFirstApply) throwBoom()
    await h.run("Restart", { after: [madeMarker], command: restartCommand })
  }, mode)
}

/** Runs a host whose first apply changes `Make marker` and runs the run after it, then fails, then runs it in `mode`. */
export const resumeAfterRunCompleted = async (mode: Mode) => {
  const marker = await createMarker()
  return runAfterApply(async (h, isFirstApply) => {
    const madeMarker = await h.ensure("Make marker", marker)
    await h.run("Restart", { after: [madeMarker], command: "true" })
    if (isFirstApply) throwBoom()
  }, mode)
}

/** Plans a host with `fn` and returns its block, as the CLI builds it. */
export const planBlock = async (fn: HostFunction, name = "a") =>
  toHostBlock(await runNamedHost(name, fn, "plan"), "plan")
