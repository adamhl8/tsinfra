import { describe, expect, it } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"

import {
  createSession,
  fileOrMessage,
  getFailedCommandOutput,
  loadHostDefinition,
  prepareAndRunHost,
} from "#core/__tests__/session.ts"
import { host } from "#core/hosts/host.ts"
import { renderHostBlock } from "#report.ts"
import { toShownHostBlock } from "#report/filter.ts"
import { toHostBlock } from "#report/host-block.ts"

describe("a user with no sudo rule", () => {
  it("should fail straight away when a step needs sudo", async () => {
    const { host: h, hostRecord } = await createSession("plan")

    expect(await fileOrMessage(h, "/etc/tsinfra-docker-x", "a\n", { sudo: true })).toBe(
      "failed to compare the host with what the step wants -> failed to read the details of '/etc/tsinfra-docker-x' -> exited with code 1",
    )
    expect(getFailedCommandOutput(hostRecord.failure?.error)?.stderr).toContain("sudo: a password is required")
  })

  it("should hint at the sudo option when a step's sudo needs a password", async () => {
    const hostRecord = await prepareAndRunHost(
      loadHostDefinition(
        host({ name: "a", target: "@local" }, async (h) => {
          await h.file("/etc/tsinfra-docker-x", "a\n", { sudo: true })
        }),
      ),
      "plan",
    )

    const shownHostBlock = toShownHostBlock(toHostBlock(hostRecord, "plan"), 0)

    expect(renderHostBlock(shownHostBlock, { verbosity: 0 })).toContain(
      "sudo needs a password on this host, so set the sudo option on host()",
    )
  })

  it("should make a script's own sudo fail instead of prompting", async () => {
    const { host: h } = await createSession("plan")

    expect(await h.inspect("sudo true")).toStrictEqual({
      stdout: "",
      stderr: "sudo: a password is required",
      exitCode: 1,
    })
  })

  it("should fail at chown on a group the user isn't in, and leave no temp file", async () => {
    const directory = await makeTempDir()
    const filePath = path.join(directory, "app.conf")
    const { host: h, hostRecord } = await createSession("apply")

    expect(await fileOrMessage(h, filePath, "a\n", { group: "sonarr" })).toBe(
      `failed to run the fix -> failed to write '${filePath}' -> exited with code 1`,
    )
    expect(getFailedCommandOutput(hostRecord.failure?.error)?.stderr).toStartWith("chown: ")
    expect(await readdir(directory)).toStrictEqual([])
  })
})
