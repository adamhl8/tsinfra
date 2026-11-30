import { describe, expect, it } from "bun:test"
import process from "node:process"

import { $ } from "bun"

import { castInvalid, createSession } from "#core/__tests__/session.ts"
import type { Arch, OsRelease, Platform } from "#core/hosts/prepare/host-details/facts.ts"

// Give Go's names for the platform and CPU running the tests, which is the host on `@local`.
const GO_PLATFORMS: Partial<Record<NodeJS.Platform, Platform>> = { darwin: "darwin", linux: "linux" }
const GO_ARCHES: Partial<Record<NodeJS.Architecture, Arch>> = { x64: "amd64", arm64: "arm64" }

// Print `ID_LIKE` unquoted and last, so the shell splits it into the trailing lines.
const READ_OWN_OS_RELEASE_SCRIPT = `. /etc/os-release
printf '%s\\n' "\${ID-}" "\${VERSION_ID-}" "\${VERSION_CODENAME-}" "\${PRETTY_NAME-}" \${ID_LIKE-}`

// Treat an empty value as left out, because the script prints every name.
const toValue = (value: string | undefined) => (value === "" ? undefined : value)

/** Reads this machine's os-release through `sh`, apart from tsinfra, so the test holds on any distribution. */
const readOwnOsRelease = async (): Promise<OsRelease> => {
  const output = await $`sh -c ${READ_OWN_OS_RELEASE_SCRIPT}`.text()
  const [id = "", versionId, versionCodename, prettyName, ...idLike] = output.trimEnd().split("\n")
  return {
    id,
    idLike,
    versionId: toValue(versionId),
    versionCodename: toValue(versionCodename),
    prettyName: toValue(prettyName),
  }
}

describe("h.facts", () => {
  it("should name the host's platform and CPU by Go's names, with no warning", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    expect(h.facts.platform).toBe(GO_PLATFORMS[process.platform] ?? castInvalid("unknown"))
    expect(h.facts.arch).toBe(GO_ARCHES[process.arch] ?? castInvalid("unknown"))
    expect(hostRecord.warnings).toStrictEqual([])
  })

  it("should give the SSH user's home first, frozen with the rest", async () => {
    const hostSession = await createSession("plan")
    const { facts } = hostSession.host

    expect(facts.home).toBe(hostSession.home)
    expect(Object.keys(facts)).toStrictEqual(["home", "platform", "arch", "osRelease"])
    expect(Object.isFrozen(facts)).toBe(true)
  })

  it.skipIf(process.platform !== "darwin")("should have no os-release on a host with no os-release file", async () => {
    const { host: h } = await createSession("plan")

    expect(h.facts.osRelease).toBeUndefined()
  })

  it.skipIf(process.platform !== "linux")("should read the distribution from os-release", async () => {
    const { host: h } = await createSession("plan")

    expect(h.facts.osRelease).toStrictEqual(await readOwnOsRelease())
  })
})
