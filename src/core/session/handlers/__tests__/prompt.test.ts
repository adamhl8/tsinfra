import { describe, expect, it, setDefaultTimeout } from "bun:test"
import path from "node:path"
import process from "node:process"

import bun from "bun"
import { isErr } from "ts-explicit-errors"

import { createProject, getInstalledBin } from "#__tests__/cli-project.ts"
import { answerPrompts, countShown } from "#__tests__/terminal.ts"
import { validateHome } from "#core/hosts/prepare/host-details/facts/home.ts"
import { toSavedStatePath } from "#core/hosts/prepare/tsinfra-directory.ts"
import { savedStateFileSchema } from "#core/saved-state/schema.ts"

setDefaultTimeout(30_000)

// Match what `readline.clearLine` and `readline.cursorTo` write: erase the line, then go to its first column.
const CLEAR_PROGRESS = "\u001B[2K\u001B[1G"
const VERIFY_AGAIN = "verification failed, press Enter to verify again"
const VERIFIED_LINE = "\r\nverified\r\n"

// Match the prompt's first line, and the warning after a check that doesn't verify, because each waits for a key.
const KEY_PROMPT = /Enter to verify now|press Enter to verify again|Enter when it's done/v
const ENTER = "\r"
// Match the verify attempts note's time, in milliseconds, because the timeouts here are under a second.
const VERIFY_DURATION_MS = /verify attempts? over (?<duration>\d+)ms/v
const CTRL_C = "\u0003"
const CTRL_D = "\u0004"

/** Returns what the terminal shows for a step's prompt. */
const buildPromptLines = (prompt: string) =>
  ["press Enter to verify now · Ctrl-D to skip this host · Ctrl-C to cancel the entire run", prompt, ""].join("\r\n")

// Match the progress line that names the step, which stays above its prompt.
const NO_FIX_PROGRESS = "Applying host 'no-fix' · (manual) Grant access..."
const NO_FIX_PROMPT = buildPromptLines("Turn on Full Disk Access.")

type Project = Awaited<ReturnType<typeof createProject>>

/**
 * Applies the host `hostName` from `hosts-prompt` in `project`, in a terminal, with `hostEnv` added to its environment,
 * and types `answers` at its prompts. Returns what the terminal showed, how the process ended, and the host's open
 * changes.
 */
const applyHostInTerminal = async (
  project: Project,
  hostName: string,
  answers: string[],
  hostEnv: Record<string, string>,
) => {
  const { dir, env } = project
  const cmd = [process.execPath, getInstalledBin(dir), "apply", "--hosts-dir", path.join(dir, "hosts-prompt"), hostName]
  const runEnv = { ...env, NO_COLOR: "1", ...hostEnv }

  const { screen, exitCode, signalCode } = await answerPrompts(cmd, KEY_PROMPT, answers, runEnv)

  const home = validateHome(env["HOME"] ?? "")
  if (isErr(home)) throw home
  const savedStateFile = bun.file(toSavedStatePath(home, hostName))
  const openChanges = (await savedStateFile.exists())
    ? savedStateFileSchema.assert(await savedStateFile.text()).openChanges
    : undefined

  return { screen, exitCode, signalCode, openChanges }
}

/**
 * Applies the `manual` host `hostName` in a new project, in a terminal, and types `answers` at its prompts. Its check
 * matches from call `matchOn` on. Returns what `applyHostInTerminal` does, and how many times the check ran.
 */
const applyInTerminal = async (hostName: string, matchOn: number, answers: string[]) => {
  const project = await createProject()
  const countFile = path.join(project.dir, "count")
  const hostEnv = { COUNT_FILE: countFile, MATCH_ON: String(matchOn) }

  const terminalApply = await applyHostInTerminal(project, hostName, answers, hostEnv)
  const checkCount = Number(await bun.file(countFile).text())

  return { ...terminalApply, checkCount }
}

/** Applies the `prompt-run` host in `project`, in a terminal, and types `answers` at its prompts. */
const applyPromptRunInTerminal = async (project: Project, answers: string[]) =>
  applyHostInTerminal(project, "prompt-run", answers, { MARKER_FILE: path.join(project.dir, "marker") })

const PROMPT_RUN_LINES = [
  "press Enter when it's done · Ctrl-D to skip this host · Ctrl-C to cancel the entire run",
  "Log out and back in.",
  "",
].join("\r\n")

describe("h.manual in a terminal", () => {
  it("should prompt right after the check with no fix, check at each Enter until it matches, and report it", async () => {
    const { screen, exitCode, checkCount } = await applyInTerminal("no-fix", 3, [ENTER, ENTER])

    expect(exitCode).toBe(0)
    expect(checkCount).toBe(3)
    expect(screen).toContain(
      `${CLEAR_PROGRESS}${NO_FIX_PROGRESS}\r\n${NO_FIX_PROMPT}${VERIFY_AGAIN}${VERIFIED_LINE}\r\n${NO_FIX_PROGRESS}`,
    )
    expect(countShown(screen, VERIFY_AGAIN)).toBe(1)
    expect(screen).toEndWith(
      "  ~ change: (manual) Grant access\r\n      prompted: Turn on Full Disk Access.\r\n\r\nno-fix   1 change (1 prompted)\r\n",
    )
  })

  it("should not prompt when the fix is enough", async () => {
    const { screen, exitCode, checkCount } = await applyInTerminal("with-fix", 2, [])

    expect(exitCode).toBe(0)
    expect(checkCount).toBe(2)
    expect(screen).not.toContain("Enter to verify now")
  })

  it("should prompt after the first check after a fix that isn't enough", async () => {
    const { screen, exitCode, checkCount } = await applyInTerminal("with-fix", 3, [ENTER])

    expect(exitCode).toBe(0)
    expect(checkCount).toBe(3)
    expect(screen).toContain(buildPromptLines("Approve the prompts macOS shows."))
    expect(screen).not.toContain(VERIFY_AGAIN)
  })

  it("should fail the host at Ctrl-D, and leave its change open", async () => {
    const { screen, exitCode, checkCount, openChanges } = await applyInTerminal("no-fix", 99, [CTRL_D])

    expect(exitCode).toBe(1)
    expect(checkCount).toBe(1)
    expect(screen).toContain(`${NO_FIX_PROMPT}skipping host\r\n\r\n`)
    expect(screen).toContain("skipped at the prompt")
    expect(openChanges).toStrictEqual({ "Grant access": [] })
  })

  it("should end the run at Ctrl-C", async () => {
    const { signalCode, checkCount } = await applyInTerminal("no-fix", 99, [CTRL_C])

    expect(signalCode).toBe("SIGINT")
    expect(checkCount).toBe(1)
  })

  it("should check every interval with autoVerify, and say it's verified with no key once the check matches", async () => {
    const { screen, exitCode, checkCount } = await applyInTerminal("auto-verify", 5, [])

    expect(exitCode).toBe(0)
    expect(checkCount).toBe(5)
    expect(screen).toContain(
      "press Enter to verify now (verifying automatically every 100ms) · Ctrl-D to skip this host",
    )
    expect(screen).not.toContain(VERIFY_AGAIN)
    expect(screen).toContain(`${VERIFIED_LINE}\r\n`)
  })

  it("should check at Enter with autoVerify before its interval is up, and say when that check doesn't verify", async () => {
    const { screen, exitCode, checkCount } = await applyInTerminal("auto-verify-slow", 3, [ENTER, ENTER])

    expect(exitCode).toBe(0)
    expect(checkCount).toBe(3)
    expect(countShown(screen, VERIFY_AGAIN)).toBe(1)
  })

  it("should fail the host when autoVerify's timeout passes, show its prompt as prompted, and leave its change open", async () => {
    const { screen, exitCode, openChanges } = await applyInTerminal("auto-verify-timeout", 99, [])

    expect(exitCode).toBe(1)
    expect(screen).toContain("verification failed after the 500ms timeout, skipping host\r\n\r\n")
    expect(screen).toContain(
      [
        "  ! failed: (manual) Grant access",
        "      verification failed after the 500ms timeout",
        "        prompted: Turn on Full Disk Access.",
        "",
      ].join("\r\n"),
    )
    expect(screen).not.toContain(VERIFIED_LINE)
    expect(openChanges).toStrictEqual({ "Grant access": [] })
    // Time the verify phase from when the prompt shows, though its first check waits an interval.
    expect(Number(VERIFY_DURATION_MS.exec(screen)?.groups?.["duration"])).toBeGreaterThanOrEqual(500)
  })
})

describe("h.run in a terminal", () => {
  it("should say it's done at Enter, and record the run on the open change it follows", async () => {
    const { screen, openChanges } = await applyPromptRunInTerminal(await createProject(), [ENTER])

    expect(screen).toContain(`${PROMPT_RUN_LINES}done\r\n\r\n`)
    expect(openChanges).toStrictEqual({ "Make marker": ["Log out"], "Log out": [], Fail: [] })
  })

  it("should leave the run off the open change it follows at Ctrl-D, and prompt again in the next apply", async () => {
    const project = await createProject()
    const skippedApply = await applyPromptRunInTerminal(project, [CTRL_D])
    const nextApply = await applyPromptRunInTerminal(project, [ENTER])

    expect(skippedApply.exitCode).toBe(1)
    expect(skippedApply.screen).toContain(`${PROMPT_RUN_LINES}skipping host\r\n\r\n`)
    expect(skippedApply.openChanges).toStrictEqual({ "Make marker": [], "Log out": [] })
    expect(nextApply.screen).toContain(PROMPT_RUN_LINES)
    expect(nextApply.openChanges).toStrictEqual({ "Make marker": ["Log out"], "Log out": [], Fail: [] })
  })
})
