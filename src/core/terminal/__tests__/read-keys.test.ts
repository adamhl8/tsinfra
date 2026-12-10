import { describe, expect, it } from "bun:test"
import path from "node:path"
import process from "node:process"

import { answerPrompts } from "#__tests__/terminal.ts"

const FIXTURE = path.join(import.meta.dir, "fixtures", "read-keys.ts")
const PROMPT = "press: "

/** Runs the fixture in a terminal and types each of `answers` as the prompt shows, with the fixture's `mode`. */
const pressKeys = async (answers: string[], mode?: "before-next-key") => {
  const cmd = mode === undefined ? [process.execPath, FIXTURE] : [process.execPath, FIXTURE, mode]
  const { screen, signalCode } = await answerPrompts(cmd, PROMPT, answers)
  return { screen, signalCode }
}

/** Returns what the terminal shows after `prompts` prompts, when the reader leaves stdin as it found it. */
const expectedScreen = (key: string, isSkipped: boolean, prompts = 1) =>
  `${PROMPT.repeat(prompts)}${JSON.stringify({ key, isSkipped, isRaw: false, keypressListeners: 0 })}\r\n`

describe("openKeyReader", () => {
  it("should resolve enter for Enter, without showing it", async () => {
    expect(await pressKeys(["\r"])).toStrictEqual({ screen: expectedScreen("enter", false), signalCode: undefined })
  })

  it("should ignore keys other than Enter, Ctrl-D, and Ctrl-C", async () => {
    expect(await pressKeys(["ab \u001B[A\r"])).toStrictEqual({
      screen: expectedScreen("enter", false),
      signalCode: undefined,
    })
  })

  it("should resolve skip for Ctrl-D", async () => {
    expect(await pressKeys(["\u0004"])).toStrictEqual({ screen: expectedScreen("skip", true), signalCode: undefined })
  })

  it("should end the process with SIGINT for Ctrl-C", async () => {
    expect(await pressKeys(["a\u0003"])).toStrictEqual({ screen: PROMPT, signalCode: "SIGINT" })
  })

  it("should drop an Enter pressed while no nextKey waits", async () => {
    expect(await pressKeys(["\r", "\u0004"], "before-next-key")).toStrictEqual({
      screen: expectedScreen("skip", true, 2),
      signalCode: undefined,
    })
  })

  it("should keep a Ctrl-D pressed while no nextKey waits", async () => {
    expect(await pressKeys(["\u0004"], "before-next-key")).toStrictEqual({
      screen: expectedScreen("skip", true, 2),
      signalCode: undefined,
    })
  })

  it("should end the process with SIGINT for Ctrl-C while no nextKey waits", async () => {
    expect(await pressKeys(["\u0003"], "before-next-key")).toStrictEqual({ screen: PROMPT, signalCode: "SIGINT" })
  })
})
