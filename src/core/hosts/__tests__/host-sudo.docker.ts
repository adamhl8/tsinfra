import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"

import { createSession, fileOrMessage, writeFakeTool } from "#core/__tests__/session.ts"

describe("a host's options with real sudo", () => {
  it("should reach a sudo: true file's validate command, after sudo resets the environment and PATH", async () => {
    const binDir = await makeTempDir()
    await writeFakeTool(binDir, "check-config", `test "$(id -u)|$URL|$TOKEN" = '0|u|s3cret' && grep -qx 'port=80' "$1"`)
    const { host: h } = await createSession("apply", {
      env: { URL: "u" },
      secretEnv: { TOKEN: "s3cret" },
      path: [binDir],
    })

    const result = await fileOrMessage(h, path.join(await makeTempDir(), "app.conf"), "port=80\n", {
      sudo: true,
      validate: (tempPath) => `check-config ${tempPath}`,
    })

    expect(result).toMatchObject({ changed: true })
  })
})
