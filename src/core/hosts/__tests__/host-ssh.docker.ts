import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import path from "node:path"
import process from "node:process"

import { makeTempDir } from "@adamhl8/configs/test"

import { createSessionOn, fileOrMessage, readOrMessage, writeFakeTool } from "#core/__tests__/session.ts"
import { SSHD_TARGET, startSshd, stopSshd } from "#core/__tests__/sshd.ts"
import { closeConnections } from "#core/transport.ts"

beforeAll(async () => {
  await startSshd()
})

afterAll(async () => {
  await closeConnections([SSHD_TARGET])
  await stopSshd()
})

/** Creates a session over ssh for a host whose `path` holds the program `name`, in the SSH user's home. */
const createSessionWithProgram = async (name: string, body: string) => {
  const hostSession = await createSessionOn(SSHD_TARGET, "apply", {
    env: { URL: "u" },
    secretEnv: { TOKEN: "s3cret" },
    path: ["~/.bun/bin"],
  })
  await writeFakeTool(path.join(hostSession.home, ".bun", "bin"), name, body)
  return hostSession
}

describe("a host's options over ssh", () => {
  it("should reach a step's command", async () => {
    const { host: h } = await createSessionWithProgram(
      "print-environment",
      `printf '%s|%s|%s' "$(id -u)" "$URL" "$TOKEN"`,
    )

    expect(await readOrMessage(h, "print-environment")).toBe(`${process.getuid?.()}|u|s3cret`)
  })

  it("should reach a sudo: true file's validate command, with ~/ as the SSH user's home, not root's", async () => {
    const { host: h } = await createSessionWithProgram(
      "check-config",
      `test "$(id -u)|$URL|$TOKEN" = '0|u|s3cret' && grep -qx 'port=80' "$1"`,
    )

    const result = await fileOrMessage(h, path.join(await makeTempDir(), "app.conf"), "port=80\n", {
      sudo: true,
      validate: (tempPath) => `check-config ${tempPath}`,
    })

    expect(result).toMatchObject({ changed: true })
  })
})
