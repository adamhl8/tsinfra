import { describe, expect, it } from "bun:test"

import { toEtcHosts } from "#integrations/hostname/etc-hosts.ts"

describe("toEtcHosts", () => {
  it("should put the name on the line for 127.0.1.1, and keep every other line", () => {
    const etcHosts = "127.0.0.1\tlocalhost\n127.0.1.1 old.example.com old\n\n# IPv6\n::1 localhost ip6-localhost\n"

    expect(toEtcHosts(etcHosts, "sonarr")).toBe(
      "127.0.0.1\tlocalhost\n127.0.1.1\tsonarr\n\n# IPv6\n::1 localhost ip6-localhost\n",
    )
  })

  it("should add a line for 127.0.1.1 at the end when there's none", () => {
    const etcHosts = "127.0.0.1\tlocalhost\n172.17.0.2\t3f2a9c1b\n"

    expect(toEtcHosts(etcHosts, "sonarr")).toBe("127.0.0.1\tlocalhost\n172.17.0.2\t3f2a9c1b\n127.0.1.1\tsonarr\n")
  })

  it("should leave a commented-out line for 127.0.1.1 alone", () => {
    expect(toEtcHosts("#127.0.1.1 old", "sonarr")).toBe("#127.0.1.1 old\n127.0.1.1\tsonarr\n")
  })

  it("should write only the line for an empty file", () => {
    expect(toEtcHosts("", "sonarr")).toBe("127.0.1.1\tsonarr\n")
  })
})
