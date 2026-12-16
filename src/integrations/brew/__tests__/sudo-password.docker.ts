import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import bun, { $ } from "bun"

import { createFakeToolSession } from "#core/__tests__/session.ts"
import { brewPackages } from "#integrations/brew/index.ts"

// `setup.sh` gives this user this password.
const PASSWORD = "it's tsinfra"
const FAKE_BREW = path.join(import.meta.dir, "fixtures/fake-brew.sh")

describe("brewPackages on a host with a sudo password", () => {
  it("should give brew's own sudo the password through a helper in the tsinfra directory", async () => {
    const stateDir = await makeTempDir()
    const fakeBrew = `BREW_STATE='${stateDir}' exec sh '${FAKE_BREW}' "$@"`
    const { host: h, hostRecord } = await createFakeToolSession(
      "apply",
      { brew: fakeBrew },
      { sudo: { password: PASSWORD } },
    )
    await brewPackages(h, { brews: ["git"] })
    const helperPath = path.join(h.meta.tsinfraDirectory, "brew", "askpass.sh")

    expect(await bun.file(path.join(stateDir, "install-sudo-uid")).text()).toBe("0\n")
    expect((await $`stat -c %a ${helperPath}`.text()).trim()).toBe("700")
    expect(JSON.stringify(hostRecord)).not.toContain(PASSWORD)
  })
})
