import { describe, expect, it } from "bun:test"
import path from "node:path"

import { makeTempDir } from "@adamhl8/configs/test"
import { attempt, isErr, messageChain } from "ts-explicit-errors"

import { castInvalid, createSession, getFailureMessage, writeFakeTool } from "#core/__tests__/session.ts"
import { getFinishedStepRecords } from "#core/recorder/records/host.ts"
import { getStepCommands } from "#core/recorder/records/step.ts"
import type { Host } from "#core/session.ts"
import type { ReadOptions } from "#core/session/handlers/read.ts"
import type { ChangeFunction } from "#core/session/handlers/shared/change.ts"
import type { StepKind } from "#core/session/step.ts"

const SECRET = "s3cret-value"

// Build the secret from two parts, so a command's own text doesn't hold it.
const PRINT_SECRET = "printf '%s-%s' s3cret value"

/** Reads `cmd` with `options`, and returns its output, or the thrown error's message chain. */
const readOrMessage = async (h: Host, cmd: string, options: ReadOptions) => {
  const output = await attempt(async () => h.read(cmd, options))
  return isErr(output) ? messageChain(output) : output
}

/** Returns each finished step's name, options, and the stdout each of its commands recorded. */
const getRecordedSteps = (hostSession: Awaited<ReturnType<typeof createSession>>) =>
  getFinishedStepRecords(hostSession.hostRecord).map((stepRecord) => ({
    name: stepRecord.name,
    options: stepRecord.options,
    stdouts: getStepCommands(stepRecord).map(({ output }) =>
      output === undefined || isErr(output) ? undefined : output.stdout,
    ),
  }))

/** Returns the tool call each finished step's commands recorded, keyed by each command. */
const getRecordedToolCalls = (hostSession: Awaited<ReturnType<typeof createSession>>) =>
  getFinishedStepRecords(hostSession.hostRecord).map((stepRecord) =>
    Object.fromEntries(getStepCommands(stepRecord).map(({ cmd, toolCall }) => [cmd, toolCall])),
  )

describe("env and secretEnv", () => {
  it("should give h.read's command its variables, each value as it is", async () => {
    const { host: h } = await createSession()
    const value = `a $HOME "b" 'c'`

    expect(await h.read('printf "%s|%s" "$V" "$T"', { env: { V: value }, secretEnv: { T: "t" } })).toBe(`${value}|t`)
  })

  it("should record h.read's options with each secret masked, and mask the secret in its output", async () => {
    const hostSession = await createSession()
    const stdout = await hostSession.host.read('printf %s "$TOKEN"', {
      env: { URL: "u" },
      secretEnv: { TOKEN: SECRET },
    })

    expect({
      stdout,
      steps: getRecordedSteps(hostSession),
      hasSecret: JSON.stringify(hostSession.hostRecord).includes(SECRET),
    }).toStrictEqual({
      stdout: SECRET,
      steps: [
        {
          name: 'printf %s "$TOKEN"',
          options: { env: { URL: "u" }, secretEnv: { TOKEN: "[MASKED]" } },
          stdouts: ["[MASKED]"],
        },
      ],
      hasSecret: false,
    })
  })

  it("should give an ensure's check, fix, and check function's tools its variables", async () => {
    const { host: h } = await createSession("apply")
    const filePath = path.join(await makeTempDir(), "token")
    const stepEnv = { env: { FILE: filePath }, secretEnv: { TOKEN: SECRET } }

    const written = await h.ensure("Write the token", {
      want: true,
      check: 'grep -qxF "$TOKEN" "$FILE"',
      fix: String.raw`printf "%s\n" "$TOKEN" > "$FILE"`,
      ...stepEnv,
    })
    const read = await h.ensure("Read the token", {
      want: SECRET,
      check: async ({ read: readTool }) => readTool('cat "$FILE"'),
      fix: "false",
      ...stepEnv,
    })

    expect([written.changed, read.changed, await Bun.file(filePath).text()]).toStrictEqual([true, false, `${SECRET}\n`])
  })

  it("should give a run's command and its function's exec its variables", async () => {
    const { host: h } = await createSession("apply")
    const filePath = path.join(await makeTempDir(), "out")
    const env = { FILE: filePath, V: "v" }

    await h.run("Write V", { after: "always", command: 'printf %s "$V" > "$FILE"', env })
    await h.run("Append V", {
      after: "always",
      command: async ({ exec }) => {
        await exec('printf %s "$V" >> "$FILE"')
      },
      env,
    })

    expect(await Bun.file(filePath).text()).toBe("vv")
  })

  it("should give a tool call's env over the step's secretEnv for that call only, and keep the step's secret masked", async () => {
    const hostSession = await createSession("apply")
    const outputs: string[] = []
    await hostSession.host.run("Print the token", {
      after: "always",
      command: async ({ exec }) => {
        outputs.push(await exec('printf %s "$TOKEN"', { env: { TOKEN: "plain" } }), await exec('printf "%s" "$TOKEN"'))
      },
      secretEnv: { TOKEN: SECRET },
    })

    expect({
      outputs,
      stdouts: getRecordedSteps(hostSession).map(({ stdouts }) => stdouts),
      hasSecret: JSON.stringify(hostSession.hostRecord).includes(SECRET),
    }).toStrictEqual({ outputs: ["plain", SECRET], stdouts: [["plain", "[MASKED]"]], hasSecret: false })
  })

  it("should mask a tool call's secret in its record, and in a later step", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Print the token", {
      after: "always",
      command: async ({ exec }) => {
        await exec('printf %s "$TOKEN"', { secretEnv: { TOKEN: SECRET } })
      },
    })
    await hostSession.host.read(PRINT_SECRET)

    expect({
      stdouts: getRecordedSteps(hostSession).map(({ stdouts }) => stdouts),
      toolCalls: getRecordedToolCalls(hostSession),
      hasSecret: JSON.stringify(hostSession.hostRecord).includes(SECRET),
    }).toStrictEqual({
      stdouts: [["[MASKED]"], ["[MASKED]"]],
      toolCalls: [
        { 'printf %s "$TOKEN"': { toolName: "exec", options: { secretEnv: { TOKEN: "[MASKED]" } } } },
        { [PRINT_SECRET]: undefined },
      ],
      hasSecret: false,
    })
  })

  it("should set PATH to exactly the text given, without expanding it", async () => {
    const { host: h } = await createSession()

    expect(await h.read('printf %s "$PATH"', { env: { PATH: "/opt/bin:$PATH" } })).toBe("/opt/bin:$PATH")
  })

  it("should fail the step for a name that isn't a valid shell name", async () => {
    const hostSession = await createSession()

    expect(await readOrMessage(hostSession.host, "true", { env: { "MY-TOKEN": "x", "1A": "y" } })).toBe(
      "failed to validate the options given to 'read' -> env must be valid variable names, of letters, digits, and underscores, not starting with a digit (was 'MY-TOKEN', '1A')",
    )
    expect(hostSession.hostRecord.failure?.kind).toBe("step")
  })

  it("should fail the step for a value that isn't a string", async () => {
    const { host: h } = await createSession()

    expect(await readOrMessage(h, "true", { secretEnv: { PORT: castInvalid(8080) } })).toBe(
      "failed to validate the options given to 'read' -> secretEnv.PORT must be a string",
    )
  })

  it("should fail the step for a name in both env and secretEnv", async () => {
    const { host: h } = await createSession()

    expect(await readOrMessage(h, "true", { env: { TOKEN: "a" }, secretEnv: { TOKEN: "b" } })).toBe(
      "failed to validate the options given to 'read' -> must be names in only one of env and secretEnv (was 'TOKEN')",
    )
  })

  it("should fail a tool for a name in both env and secretEnv", async () => {
    const hostSession = await createSession("plan")
    await attempt(async () =>
      hostSession.host.ensure("Have a token", {
        want: "",
        check: async ({ read }) => read("true", { env: { TOKEN: "a" }, secretEnv: { TOKEN: "b" } }),
        fix: "false",
      }),
    )

    expect(getFailureMessage(hostSession)).toBe(
      "failed to compare the host with what the step wants -> failed to validate the options given to 'read' -> must be names in only one of env and secretEnv (was 'TOKEN')",
    )
  })
})

describe("path", () => {
  it("should let a step run a program an earlier step installed", async () => {
    const { host: h } = await createSession()
    const binDir = path.join(await makeTempDir(), "bin")
    const toolPath = path.join(binDir, "late-tool")

    await h.ensure("Install late-tool", {
      want: true,
      check: "command -v late-tool",
      fix: `mkdir '${binDir}' && printf '#!/bin/sh\\necho found' >'${toolPath}' && chmod +x '${toolPath}'`,
      path: [binDir],
    })

    expect(await h.read("late-tool", { path: [binDir] })).toBe("found")
  })

  it("should put a tool call's entries in front of its step's, and both in front of PATH", async () => {
    const { host: h } = await createSession()
    const hostPath = await h.read('printf %s "$PATH"')
    const toolPaths: string[] = []

    await h.run("Read PATH", {
      after: "always",
      path: ["/step-1", "/step-2"],
      command: async ({ exec }) => {
        toolPaths.push(
          await exec('printf %s "$PATH"', { path: ["/tool-1", "/tool-2"] }),
          await exec('printf %s "$PATH"'),
        )
      },
    })

    expect(toolPaths).toStrictEqual([`/tool-1:/tool-2:/step-1:/step-2:${hostPath}`, `/step-1:/step-2:${hostPath}`])
  })

  it("should put every entry in front of a PATH that env sets, wherever it's set", async () => {
    const { host: h } = await createSession()
    const toolPaths: string[] = []

    await h.run("Read PATH", {
      after: "always",
      env: { PATH: "/from-step" },
      path: ["/step"],
      command: async ({ exec }) => {
        toolPaths.push(
          await exec('printf %s "$PATH"', { path: ["/tool"] }),
          await exec('printf %s "$PATH"', { env: { PATH: "/from-tool" } }),
        )
      },
    })

    expect(toolPaths).toStrictEqual(["/tool:/step:/from-step", "/step:/from-tool"])
  })

  it("should resolve ~/ to the host's home, on a step and a tool call", async () => {
    const { host: h, home } = await createSession()
    const toolPaths: string[] = []

    await h.run("Read PATH", {
      after: "always",
      env: { PATH: "/only" },
      path: ["~/step/bin"],
      command: async ({ exec }) => {
        toolPaths.push(await exec('printf %s "$PATH"', { path: ["~/tool/bin"] }))
      },
    })

    expect(toolPaths).toStrictEqual([`${home}/tool/bin:${home}/step/bin:/only`])
  })

  it("should find a program in a directory whose name holds shell syntax", async () => {
    const { host: h } = await createSession()
    const binDir = path.join(await makeTempDir(), `a b'c "$HOME"`)
    await writeFakeTool(binDir, "odd-tool", "echo found")

    expect(await h.read("odd-tool", { path: [binDir] })).toBe("found")
  })

  it("should leave PATH as it is for an empty list", async () => {
    const { host: h } = await createSession()

    expect(await h.read('printf %s "$PATH"', { env: { PATH: "/only" }, path: [] })).toBe("/only")
  })

  it.each([
    ["a relative path", ["/opt/go/bin", "bin"], "path[1] must be an absolute path, starting with / or ~/"],
    ["a path with a variable", ["$HOME/bin"], "path[0] must be an absolute path, starting with / or ~/"],
    ["a path with a '..' segment", ["/opt/../bin"], "path[0] must be a path without a '..' segment"],
    ["a path with a ':'", ["/opt/a:/opt/b"], "path[0] must be a path without a ':'"],
    ["a value that isn't an array", castInvalid("/opt/go/bin"), "path must be an array"],
  ])("should fail the step for %s", async (_, pathEntries, reason) => {
    const { host: h } = await createSession()

    expect(await readOrMessage(h, "true", { path: pathEntries })).toBe(
      `failed to validate the options given to 'read' -> ${reason}`,
    )
  })

  it("should fail a tool for a relative path", async () => {
    const hostSession = await createSession("plan")
    await attempt(async () =>
      hostSession.host.ensure("Install go", {
        want: "",
        check: async ({ read }) => read("true", { path: ["bin"] }),
        fix: "false",
      }),
    )

    expect(getFailureMessage(hostSession)).toBe(
      "failed to compare the host with what the step wants -> failed to validate the options given to 'read' -> path[0] must be an absolute path, starting with / or ~/",
    )
  })

  it("should accept an empty list, an absolute path, and a path that starts with ~/", async () => {
    const { host: h } = await createSession()

    expect(await readOrMessage(h, "echo a", { path: [] })).toBe("a")
    expect(await readOrMessage(h, "echo b", { path: ["/opt/go/bin", "~/.bun/bin"] })).toBe("b")
  })
})

describe("maskOutput", () => {
  it("should mask h.read's output in the record, and the value in a later step, and still return it", async () => {
    const hostSession = await createSession()
    const stdout = await hostSession.host.read(PRINT_SECRET, { maskOutput: true })
    await hostSession.host.read(`echo ${SECRET}`)

    expect({ stdout, steps: getRecordedSteps(hostSession) }).toStrictEqual({
      stdout: SECRET,
      steps: [
        { name: PRINT_SECRET, options: { maskOutput: true }, stdouts: ["[MASKED]"] },
        { name: "echo [MASKED]", options: {}, stdouts: ["[MASKED]\n"] },
      ],
    })
  })

  it("should mask h.inspect's stdout in the record, and still return it", async () => {
    const hostSession = await createSession()
    const { stdout } = await hostSession.host.inspect(PRINT_SECRET, { maskOutput: true })

    expect({ stdout, stdouts: getRecordedSteps(hostSession).map(({ stdouts }) => stdouts) }).toStrictEqual({
      stdout: SECRET,
      stdouts: [["[MASKED]"]],
    })
  })

  it("should mask a tool's output in the record", async () => {
    const hostSession = await createSession("plan")
    await hostSession.host.ensure("Have a secret", {
      want: true,
      check: async ({ read }) => (await read(PRINT_SECRET, { maskOutput: true })) === SECRET,
      fix: "false",
    })

    expect(getRecordedSteps(hostSession).map(({ stdouts }) => stdouts)).toStrictEqual([["[MASKED]"]])
  })

  it("should fail h.read for a maskOutput that isn't a boolean", async () => {
    const { host: h } = await createSession()

    expect(await readOrMessage(h, "true", { maskOutput: castInvalid("yes") })).toBe(
      `failed to validate the options given to 'read' -> maskOutput must be boolean`,
    )
  })

  it("should fail a tool for a maskOutput that isn't a boolean", async () => {
    const hostSession = await createSession("plan")
    await attempt(async () =>
      hostSession.host.ensure("Have a secret", {
        want: "",
        check: async ({ read }) => read("true", { maskOutput: castInvalid("yes") }),
        fix: "false",
      }),
    )

    expect(getFailureMessage(hostSession)).toBe(
      `failed to compare the host with what the step wants -> failed to validate the options given to 'read' -> maskOutput must be boolean`,
    )
  })
})

/** Calls each kind of step with `extraOptions` among its options, in a spread, which TypeScript doesn't check for them. */
const CALLS_WITH_EXTRA_OPTIONS: Record<StepKind, (h: Host, extraOptions: object) => Promise<unknown>> = {
  read: async (h, extraOptions) => h.read("true", { ...extraOptions, env: {} }),
  inspect: async (h, extraOptions) => h.inspect("true", { ...extraOptions, env: {} }),
  file: async (h, extraOptions) => h.file("/missing/a", "a\n", { ...extraOptions, needs: [] }),
  link: async (h, extraOptions) => h.link("/missing/a", "/missing/b", { ...extraOptions, needs: [] }),
  dir: async (h, extraOptions) => h.dir("/missing/a", { ...extraOptions, needs: [] }),
  ensure: async (h, extraOptions) => h.ensure("a", { ...extraOptions, want: true, check: "true", fix: "true" }),
  manual: async (h, extraOptions) => h.manual("a", { ...extraOptions, want: true, check: "true", prompt: "Do it" }),
  run: async (h, extraOptions) => h.run("a", { ...extraOptions, after: "always", command: "true" }),
}

const CALL_ENTRIES = Object.entries(CALLS_WITH_EXTRA_OPTIONS)

/** Runs `callStep` in `apply`, and returns the host's failure message and the commands the host ran. */
const runFailingStep = async (callStep: (h: Host) => Promise<unknown>) => {
  const hostSession = await createSession("apply")
  await attempt(async () => callStep(hostSession.host))
  const cmds = getFinishedStepRecords(hostSession.hostRecord).flatMap((stepRecord) =>
    getStepCommands(stepRecord).map(({ cmd }) => cmd),
  )
  return { message: getFailureMessage(hostSession), cmds }
}

describe("options a step or a tool doesn't take", () => {
  it.each(CALL_ENTRIES)("should fail %s for an unknown option, and run nothing", async (kind, callWithExtraOptions) => {
    expect(await runFailingStep(async (h) => callWithExtraOptions(h, { unknown: true }))).toStrictEqual({
      message: `failed to validate the options given to '${kind}' -> unknown must be removed`,
      cmds: [],
    })
  })

  it.each(["read", "inspect", "ensure", "manual", "run"] as const)(
    "should fail %s for sudo, and run nothing",
    async (kind) => {
      const callWithExtraOptions = CALLS_WITH_EXTRA_OPTIONS[kind]

      expect(await runFailingStep(async (h) => callWithExtraOptions(h, { sudo: true }))).toStrictEqual({
        message: `failed to validate the options given to '${kind}' -> sudo must be removed`,
        cmds: [],
      })
    },
  )

  it("should fail a tool for sudo, and run nothing", async () => {
    const asRoot = { sudo: true }
    const command: ChangeFunction = async ({ exec }) => {
      await exec("true", { ...asRoot, env: {} })
    }

    expect(await runFailingStep(async (h) => h.run("a", { after: "always", command }))).toStrictEqual({
      message: "failed to validate the options given to 'exec' -> sudo must be removed",
      cmds: [],
    })
  })

  it("should fail a run that prompts for env, which only a command takes", async () => {
    const options = castInvalid({ after: "always", prompt: "Do it", env: { A: "1" } })

    expect((await runFailingStep(async (h) => h.run("a", options))).message).toBe(
      "failed to validate the options given to 'run' -> env must be removed",
    )
  })

  it.each([
    ["ensure", { verify: { timeout: 1000, intervall: 10 } }, "verify.intervall"],
    ["manual", { autoVerify: { intervall: 10 } }, "autoVerify.intervall"],
    ["link", { targetAttributes: { modee: "644" } }, "targetAttributes.modee"],
  ] as const)("should fail %s for an unknown key inside an option", async (kind, options, optionPath) => {
    expect((await runFailingStep(async (h) => CALLS_WITH_EXTRA_OPTIONS[kind](h, options))).message).toBe(
      `failed to validate the options given to '${kind}' -> ${optionPath} must be removed`,
    )
  })

  it("should accept a step result with a key of the script's own in needs and after", async () => {
    const { host: h } = await createSession("apply")
    const result = { ...(await h.ensure("a", { want: true, check: "true", fix: "true" })), note: "mine" }

    const { changed } = await h.ensure("b", { needs: [result], want: true, check: "true", fix: "true" })
    await h.run("c", { after: [result], command: "true" })

    expect(changed).toBe(false)
  })
})

describe("tool calls", () => {
  it("should record a tool call on its command, with input as <content>", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Call the tools", {
      after: "always",
      command: async ({ exec, inspect }) => {
        await exec("cat >/dev/null", { input: "x", maskOutput: true })
        await inspect("true")
      },
    })

    expect(getRecordedToolCalls(hostSession)).toStrictEqual([
      {
        "cat >/dev/null": { toolName: "exec", options: { input: "<content>", maskOutput: true } },
        true: { toolName: "inspect", options: {} },
      },
    ])
  })

  it("should record no options for a call given only defaults", async () => {
    const hostSession = await createSession("plan")
    await hostSession.host.ensure("Check it", {
      want: "",
      check: async ({ read }) => read("true", { maskOutput: false }),
      fix: "false",
    })

    expect(getRecordedToolCalls(hostSession)).toStrictEqual([{ true: { toolName: "read", options: {} } }])
  })

  it("should record each of two calls run at once with its own options", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Call at once", {
      after: "always",
      command: async ({ exec }) => {
        await Promise.all([exec("cat >/dev/null", { input: "x" }), exec("true", { maskOutput: true })])
      },
    })

    expect(getRecordedToolCalls(hostSession)).toStrictEqual([
      {
        "cat >/dev/null": { toolName: "exec", options: { input: "<content>" } },
        true: { toolName: "exec", options: { maskOutput: true } },
      },
    ])
  })

  it("should give each of two calls run at once only its own variables", async () => {
    const hostSession = await createSession("apply")
    let outputs: string[] = []
    await hostSession.host.run("Call at once", {
      after: "always",
      command: async ({ exec }) => {
        outputs = await Promise.all([
          exec('printf %s "$V"', { env: { V: "a" } }),
          exec('printf "%s" "$V"', { env: { V: "b" } }),
        ])
      },
    })

    expect({ outputs, toolCalls: getRecordedToolCalls(hostSession) }).toStrictEqual({
      outputs: ["a", "b"],
      toolCalls: [
        {
          'printf %s "$V"': { toolName: "exec", options: { env: { V: "a" } } },
          'printf "%s" "$V"': { toolName: "exec", options: { env: { V: "b" } } },
        },
      ],
    })
  })

  it("should record a read step's options on the step, and no tool call on its command", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("cat >/dev/null", { input: "x", maskOutput: true })

    expect({
      options: getFinishedStepRecords(hostSession.hostRecord).map(({ options }) => options),
      toolCalls: getRecordedToolCalls(hostSession),
    }).toStrictEqual({
      options: [{ input: "<content>", maskOutput: true }],
      toolCalls: [{ "cat >/dev/null": undefined }],
    })
  })
})
