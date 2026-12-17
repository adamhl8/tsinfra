import { describe, expect, it } from "bun:test"
import { symlink } from "node:fs/promises"
import path from "node:path"
import process from "node:process"

import { makeTempDir } from "@adamhl8/configs/test"
import { attempt, isErr, messageChain } from "ts-explicit-errors"

import {
  createSession,
  createSessionWithFacts,
  getConvergeStepRecords,
  getStepRecords,
} from "#core/__tests__/session.ts"
import { wallpaper } from "#integrations/macos/wallpaper/index.ts"

// An image every Mac has, which is rarely the picture on a desktop.
const DEFAULT_DESKTOP = "/System/Library/CoreServices/DefaultDesktop.heic"
const TIMEOUT_MS = 30_000

// Only plan, because applying would change this Mac's own wallpaper.
const planWallpaper = async (imagePath: string) => {
  const { host: h, hostRecord } = await createSession("plan")
  const result = await attempt(async () => wallpaper(h, imagePath))
  if (isErr(result)) return { changed: undefined, got: [], message: messageChain(result) }

  const values = getConvergeStepRecords(hostRecord)[0]?.check?.comparison?.values
  const got = values?.kind === "set" ? values.got : []
  return { changed: result.changed, got, message: undefined }
}

describe.skipIf(process.platform !== "darwin")("wallpaper on this Mac", () => {
  it(
    "should plan no change for the picture on the desktops, even through a symlink, and a change for another image",
    async () => {
      const { got } = await planWallpaper(DEFAULT_DESKTOP)
      const currentPicture = got.map(String).find((picture) => picture !== DEFAULT_DESKTOP) ?? ""
      const linkPath = path.join(await makeTempDir(), "wallpaper")
      await symlink(currentPicture, linkPath)
      const samePicture = await planWallpaper(currentPicture)
      const linkedPicture = await planWallpaper(linkPath)
      const otherPicture = await planWallpaper(DEFAULT_DESKTOP)

      expect(samePicture.changed).toBe(false)
      expect(linkedPicture.changed).toBe(false)
      expect(otherPicture.changed).toBe(true)
    },
    TIMEOUT_MS,
  )

  it(
    "should fail the plan for an image that isn't there",
    async () => {
      const { message } = await planWallpaper("/tsinfra-missing.jpg")

      expect(message).toContain("The image '/tsinfra-missing.jpg' doesn't exist")
    },
    TIMEOUT_MS,
  )
})

describe("wallpaper", () => {
  it("should stop before any step on a host that isn't a Mac", async () => {
    const { host: h, hostRecord } = await createSessionWithFacts("plan", { platform: "linux" })
    const result = await attempt(async () => wallpaper(h, "/home/alice/wallpaper.jpg"))

    expect(isErr(result) ? result.message : result).toBe("'wallpaper' needs a 'darwin' host, but this host is 'linux'")
    expect(getStepRecords(hostRecord)).toStrictEqual([])
  })
})
