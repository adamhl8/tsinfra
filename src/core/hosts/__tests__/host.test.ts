import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import { messageChain } from "ts-explicit-errors"

import { createSession, loadHostDefinition, prepareAndRunHost, writeFakeTool } from "#core/__tests__/session.ts"
import { host } from "#core/hosts/host.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import { getStepCommands } from "#core/recorder/records/step.ts"

const SECRET = "s3cret-value"

// Build the secret from two parts, so a command's own text doesn't hold it.
const PRINT_SECRET = "printf '%s-%s' s3cret value"

const PRINT_VARIABLES = 'printf "%s|%s|%s" "$A" "$B" "$C"'
const PRINT_PATH = 'printf %s "$PATH"'

describe("a host's env and secretEnv", () => {
  it("should reach a step's command and its functions' tool calls", async () => {
    const { host: h } = await createSession("apply", { env: { URL: "u" }, secretEnv: { TOKEN: "t" } })
    const printBoth = 'printf "%s|%s" "$URL" "$TOKEN"'

    const { changed } = await h.ensure("Have both", {
      want: "u|t",
      check: async ({ read }) => read(printBoth),
      fix: "false",
    })

    expect([await h.read(printBoth), changed]).toStrictEqual(["u|t", false])
  })

  it("should lose to a step's value for the same name, and a step's to a tool call's", async () => {
    const { host: h } = await createSession("apply", { env: { A: "host", B: "host", C: "host" } })
    const outputs: string[] = []

    await h.run("Print the variables", {
      after: "always",
      env: { B: "step", C: "step" },
      command: async ({ exec }) => {
        outputs.push(await exec(PRINT_VARIABLES, { env: { C: "tool" } }))
      },
    })
    outputs.push(await h.read(PRINT_VARIABLES))

    expect(outputs).toStrictEqual(["host|step|tool", "host|host|host"])
  })

  it("should mask a secretEnv value in a log before the first step, and in a command's output", async () => {
    const { host: h, hostRecord } = await createSession("apply", { secretEnv: { TOKEN: SECRET } })
    h.log.info(`the token is ${SECRET}`)
    const stdout = await h.read(PRINT_SECRET)

    expect({
      stdout,
      firstEntry: hostRecord.entries[0],
      hasSecret: JSON.stringify(hostRecord).includes(SECRET),
    }).toStrictEqual({
      stdout: SECRET,
      firstEntry: { kind: "hostLog", logKind: "info", text: "the token is [MASKED]" },
      hasSecret: false,
    })
  })

  it("should mask a secretEnv value in an error the host function throws before any step", async () => {
    const throwSecret = () => {
      throw new Error(`bad token ${SECRET}`)
    }
    const { failure } = await prepareAndRunHost(
      loadHostDefinition(host({ name: "a", target: "@local", secretEnv: { TOKEN: SECRET } }, throwSecret)),
      "apply",
    )

    expect(failure && messageChain(failure.error)).toBe("bad token [MASKED]")
  })

  it("should keep a secretEnv value masked once a step sets its name to another value", async () => {
    const { host: h, hostRecord } = await createSession("apply", { secretEnv: { TOKEN: SECRET } })

    expect(await h.read('printf %s "$TOKEN"', { env: { TOKEN: "plain" } })).toBe("plain")
    expect(await h.read(PRINT_SECRET)).toBe(SECRET)
    expect(JSON.stringify(hostRecord)).not.toInclude(SECRET)
  })
})

describe("a host's path", () => {
  it("should go behind a step's and a tool call's, and in front of a PATH that env sets", async () => {
    const { host: h } = await createSession("apply", { env: { PATH: "/from-host" }, path: ["/host-1", "/host-2"] })
    const toolPaths: string[] = []

    await h.run("Read PATH", {
      after: "always",
      path: ["/step"],
      command: async ({ exec }) => {
        toolPaths.push(await exec(PRINT_PATH, { path: ["/tool"] }))
      },
    })

    expect([
      ...toolPaths,
      await h.read(PRINT_PATH),
      await h.read(PRINT_PATH, { env: { PATH: "/from-step" } }),
    ]).toStrictEqual([
      "/tool:/step:/host-1:/host-2:/from-host",
      "/host-1:/host-2:/from-host",
      "/host-1:/host-2:/from-step",
    ])
  })

  it("should resolve ~/ to the SSH user's home", async () => {
    const { host: h, home } = await createSession("apply", { env: { PATH: "/only" }, path: ["~/.bun/bin"] })

    expect(await h.read(PRINT_PATH)).toBe(`${home}/.bun/bin:/only`)
  })
})

describe("a host's environment", () => {
  it("should reach a file's validate command", async () => {
    const binDir = await makeTempDir()
    await writeFakeTool(binDir, "check-config", 'grep -qxF "$WANTED" "$1"')
    const { host: h } = await createSession("apply", { env: { WANTED: "port=80" }, path: [binDir] })

    const { changed } = await h.file(path.join(await makeTempDir(), "app.conf"), "port=80\n", {
      validate: (tempPath) => `check-config ${tempPath}`,
    })

    expect(changed).toBe(true)
  })

  it("should stay out of the options a step and a tool call record", async () => {
    const { host: h, hostRecord } = await createSession("apply", {
      env: { A: "host" },
      secretEnv: { TOKEN: SECRET },
      path: ["/host"],
    })
    await h.run("Print A", {
      after: "always",
      env: { B: "step" },
      command: async ({ exec }) => {
        await exec(PRINT_VARIABLES, { env: { C: "tool" } })
      },
    })

    const [stepRecord] = getFinishedStepRecords(hostRecord)

    expect([
      stepRecord?.options,
      ...(stepRecord ? getStepCommands(stepRecord).map(({ toolCall }) => toolCall?.options) : []),
    ]).toStrictEqual([{ env: { B: "step" } }, { env: { C: "tool" } }])
  })
})
