import { describe, expect, it } from "bun:test"
import { chmod, lstat, mkdir, stat, symlink } from "node:fs/promises"
import path from "node:path"
import process from "node:process"

import { makeTempDir } from "@adamhl8/configs/test"
import bun, { sleep } from "bun"
import { attempt, err } from "ts-explicit-errors"

import {
  changeOnce,
  createBrokenLink,
  createMarker,
  failRead,
  planBlock,
  resumeAfterFailedApply,
  resumeAfterRunCompleted,
  runAfterApply,
  runNamedHost,
  runOnce,
} from "#__tests__/host-runs.ts"
import { CONTENT_LIMIT_BYTES } from "#core/__tests__/content.ts"
import {
  castInvalid,
  createCountingCheck,
  createFakeSudoSession,
  createSession,
  createWrappedSession,
  getStepRecords,
  loadHostDefinition,
  prepareAndRunHost,
  throwBoom,
  UNREACHABLE_TARGET,
} from "#core/__tests__/session.ts"
import type { HostFunction, HostSudo } from "#core/hosts/host.ts"
import { host } from "#core/hosts/host.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import { createHostRecord, getFinishedStepRecords } from "#core/recorder/records/host.ts"
import type { Host } from "#core/session.ts"
import type { EnsureOptions } from "#core/session/handlers/ensure/options.ts"
import type { Want, WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import type { Exec, ReadTools } from "#core/session/handlers/tools.ts"
import { CommandExitError } from "#core/transport/command-exit-error.ts"
import { toMilliseconds } from "#core/utils.ts"
import type { Mode } from "#mode.ts"
import { renderHostBlock, renderStepKindAndName } from "#report.ts"
import { toShownHostBlock } from "#report/filter.ts"
import { toHostBlock } from "#report/host-block.ts"
import { hasDrift, renderSummary } from "#report/summary.ts"
import type { Verbosity } from "#report/verbosity.ts"

const isRoot = process.getuid?.() === 0

/** Builds a host's block from its record and renders it, as the CLI does. */
const renderRecord = (hostRecord: HostRecord, mode: Mode, verbosity: Verbosity = 0) =>
  renderHostBlock(toShownHostBlock(toHostBlock(hostRecord, mode), verbosity), { verbosity })

/** Builds each host's block from its record and renders their summary, as the CLI does. */
const renderRecordsSummary = (hostRecords: HostRecord[], mode: Mode, verbosity: Verbosity = 0) =>
  renderSummary(
    hostRecords.map((hostRecord) => toShownHostBlock(toHostBlock(hostRecord, mode), verbosity)),
    mode,
  )

const formatBlock = async (fn: HostFunction, mode: Mode) => renderRecord(await runNamedHost("a", fn, mode), mode)

const formatVerboseBlock = async (fn: HostFunction) => renderRecord(await runNamedHost("a", fn, "plan"), "plan", 1)

const changeAndRun = async (h: Host) => {
  const unit = await h.ensure("Write the unit", { want: true, check: "false", fix: "true" })
  await h.run("Reload systemd", { after: [unit], command: "true" })
  await h.run("Prune", { after: "always", command: "true" })
}

const stayRight = async (h: Host) => {
  const caddy = await h.ensure("Install Caddy", { want: true, check: "true", fix: "true" })
  await h.read("true")
  await h.run("Reload systemd", { after: [caddy], command: "true" })
}

const failVerify = async (h: Host) => {
  await h.ensure("Make it", { want: true, check: "echo missing >&2; false", fix: "true" })
}

const waitOnBrew = async (h: Host) => {
  const brew = await h.ensure("Install brew packages", { want: true, check: "false", fix: "true" })
  await h.ensure("Install fish plugins", { needs: [brew], want: true, check: "true", fix: "true" })
}

const waitTwiceOnBrew = async (h: Host) => {
  const brew = await h.ensure("Install brew packages", { want: true, check: "false", fix: "true" })
  await h.ensure("Install fish", { needs: [brew], want: true, check: "true", fix: "true" })
  await h.ensure("Install fish plugins", { needs: [brew], want: true, check: "true", fix: "true" })
}

const changeThenThrow = async (h: Host) => {
  await h.ensure("Pending", { want: true, check: "false", fix: "true" })
  throw new Error("boom")
}

const runStepsAtOnce = async (h: Host) => {
  await Promise.allSettled([
    h.ensure("First", { want: true, check: "sleep 0.1", fix: "true" }),
    h.ensure("Second", { want: true, check: "true", fix: "true" }),
  ])
}

const nestStep = async (h: Host) => {
  await h.ensure("Outer", {
    want: true,
    check: "false",
    fix: async () => {
      await h.ensure("Inner", { want: true, check: "true", fix: "true" })
    },
  })
}

const catchFailedExec = async (h: Host) => {
  await h.ensure("Make marker", {
    want: true,
    check: "false",
    fix: async ({ exec }) => {
      await attempt(async () => exec("exit 1"))
    },
  })
}

const failFix = async (h: Host) => {
  await h.ensure("Make it", { want: "new", check: "echo early >&2; echo old", fix: "exit 1" })
}

const failSecondCompare = async (h: Host) => {
  const marker = path.join(await makeTempDir(), "marker")
  await h.ensure("Make it", {
    want: "new",
    check: async ({ read }) => read(`test ! -f '${marker}' && echo old`),
    fix: `touch '${marker}'`,
  })
}

describe("renderHostBlock", () => {
  it("should mark a changed step with '~' and a ran step with '>' in plan", async () => {
    expect(await formatBlock(changeAndRun, "plan")).toBe(
      "a\n  ~ change: (ensure) Write the unit\n  > triggered: (run) Reload systemd",
    )
  })

  it("should mark a ranAlways step with '>' in apply", async () => {
    expect(await formatBlock(runOnce, "apply")).toBe("a\n  > always: (run) Prune")
  })

  it("should hide a ranAlways step in plan, and show it with -v", async () => {
    const hostRecord = await runNamedHost("a", runOnce, "plan")

    expect([renderRecord(hostRecord, "plan"), renderRecord(hostRecord, "plan", 1)]).toStrictEqual([
      undefined,
      "a\n  > always: (run) Prune",
    ])
  })

  it("should return nothing when every step was already right", async () => {
    expect(await formatBlock(stayRight, "plan")).toBeUndefined()
  })

  it("should show every step with --verbose, a read by its command", async () => {
    expect(await formatVerboseBlock(stayRight)).toBe(
      [
        "a",
        "  = unchanged: (ensure) Install Caddy",
        "  · observed: (read) true",
        "  = unchanged: (run) Reload systemd",
      ].join("\n"),
    )
  })

  it("should give a host with an empty script a block by default", async () => {
    expect(
      await formatBlock(async () => {
        /* empty */
      }, "plan"),
    ).toBe(["a", "  empty script"].join("\n"))
  })

  it("should show a warning about the host first, with how to report it", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async () => {
        /* empty */
      },
      "plan",
    )
    hostRecord.warnings.push({ kind: "unknownFact", fact: "platform", value: "FreeBSD" })

    expect([renderRecord(hostRecord, "plan"), renderRecordsSummary([hostRecord], "plan")]).toStrictEqual([
      [
        "a",
        "  warning: unknown platform -> FreeBSD (h.facts.platform)",
        "    please report it at https://github.com/adamhl8/tsinfra/issues, so tsinfra can name it",
        "  empty script",
      ].join("\n"),
      "a   unchanged, 1 warning",
    ])
  })

  it("should show a warning about the host recorded twice once, and count it once", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async () => {
        /* empty */
      },
      "plan",
    )
    const warning = { kind: "unknownFact", fact: "platform", value: "FreeBSD" } as const
    hostRecord.warnings.push(warning, { ...warning })

    expect([renderRecord(hostRecord, "plan"), renderRecordsSummary([hostRecord], "plan")]).toStrictEqual([
      [
        "a",
        "  warning: unknown platform -> FreeBSD (h.facts.platform)",
        "    please report it at https://github.com/adamhl8/tsinfra/issues, so tsinfra can name it",
        "  empty script",
      ].join("\n"),
      "a   unchanged, 1 warning",
    ])
  })

  it("should show a failure thrown before any step, not an empty script", async () => {
    expect(await formatBlock(throwBoom, "plan")).toBe(
      "a\n  ! failed: (host fn)\n      boom\n        thrown in the host function, outside any step",
    )
  })

  it("should put each waiting step's status reason after its own name, not in a column", async () => {
    expect(await formatBlock(waitTwiceOnBrew, "plan")).toBe(
      [
        "a",
        "  ~ change: (ensure) Install brew packages",
        "  ? waiting: (ensure) Install fish   needs 'Install brew packages'",
        "  ? waiting: (ensure) Install fish plugins   needs 'Install brew packages'",
      ].join("\n"),
    )
  })

  it("should mark a waiting step with '?' and the steps it needs", async () => {
    expect(await formatBlock(waitOnBrew, "plan")).toBe(
      [
        "a",
        "  ~ change: (ensure) Install brew packages",
        "  ? waiting: (ensure) Install fish plugins   needs 'Install brew packages'",
      ].join("\n"),
    )
  })

  it("should show a failed step's error on indented lines under it", async () => {
    expect(await formatBlock(failVerify, "apply")).toBe(
      [
        "a",
        "  ! failed: (ensure) Make it",
        "      verification failed",
        "        got:     exit code 1",
        "        want:    exit code 0",
        "        command: echo missing >&2; false",
        "        stderr:  missing",
      ].join("\n"),
    )
  })

  it("should name a failed read by its command", async () => {
    expect(await formatBlock(failRead, "plan")).toBe(
      "a\n  ! failed: (read) exit 1\n      failed to read 'exit 1' -> exited with code 1",
    )
  })

  it("should show a failure that isn't any step's after the steps", async () => {
    expect(await formatBlock(changeThenThrow, "plan")).toBe(
      "a\n  ~ change: (ensure) Pending\n  ! failed: (host fn)\n      boom\n        thrown in the host function, outside any step",
    )
  })

  it("should name a host that couldn't be prepared after its target, and count it as failed", async () => {
    const hostRecord = await prepareAndRunHost(
      loadHostDefinition(host({ name: "a", target: UNREACHABLE_TARGET }, changeThenThrow)),
      "plan",
    )
    const startError = "failed to read the ssh config for 'unreachable host' -> exited with code 255"

    expect([renderRecord(hostRecord, "plan"), renderRecordsSummary([hostRecord], "plan")]).toStrictEqual([
      `a\n  ! failed: (preparation) ${UNREACHABLE_TARGET}\n      ${startError}\n        stderr: hostname contains invalid characters`,
      "a   failed",
    ])
  })

  it("should show a hint under a host that couldn't be prepared", () => {
    const hostBlock = renderRecord(
      {
        ...createHostRecord("a", "a.lan"),
        failure: {
          kind: "preparation",
          error: new Error("Host key verification failed."),
          hints: [{ kind: "unknownHostKey", target: "a.lan" }],
        },
      },
      "plan",
    )

    expect(hostBlock).toBe(
      [
        "a",
        "  ! failed: (preparation) a.lan",
        "      Host key verification failed.",
        "        run 'ssh a.lan' once to check the host's key and save it",
      ].join("\n"),
    )
  })

  it("should show a saved state failure with its command's stderr and its note, after every step ran", () => {
    const hostBlock = renderRecord(
      {
        ...createHostRecord("a", "a.lan"),
        failure: {
          kind: "saved state",
          error: err(
            "failed to delete the saved state in '/home/a/.tsinfra/state/a.json'",
            new CommandExitError({ stdout: "", stderr: "rm: denied\n", exitCode: 1 }, "saved state delete"),
          ),
          hints: [],
        },
      },
      "apply",
    )

    expect(hostBlock).toBe(
      [
        "a",
        "  ! failed: (saved state) a.lan",
        "      failed to delete the saved state in '/home/a/.tsinfra/state/a.json' -> exited with code 1",
        "        stderr: rm: denied",
        "        every step ran, but tsinfra couldn't clear its saved state on the host, so the next apply shows the steps that changed as 'resume', and they still read as changed to the script",
      ].join("\n"),
    )
  })

  it("should show the hint for a host key that changed", () => {
    const hostBlock = renderRecord(
      {
        ...createHostRecord("a", "a.lan"),
        failure: { kind: "preparation", error: new Error("failed"), hints: [{ kind: "changedHostKey" }] },
      },
      "plan",
    )

    expect(hostBlock?.split("\n").at(-1)).toBe(
      "        if the host was recreated, remove its old key from the known_hosts line named above",
    )
  })

  it("should list the commands preparation ran under its failure with -vv, by their labels", async () => {
    const hostRecord = await prepareAndRunHost(
      loadHostDefinition(host({ name: "a", target: UNREACHABLE_TARGET }, changeThenThrow)),
      "plan",
    )

    expect([
      renderRecord(hostRecord, "plan", 1)?.split("\n").length,
      renderRecord(hostRecord, "plan", 2)?.split("\n").slice(3),
    ]).toStrictEqual([
      4,
      ["        stderr: hostname contains invalid characters", "        commands:", "          $ <ssh config>"],
    ])
  })

  it("should list preparation's commands before its hint", () => {
    const hostBlock = renderRecord(
      {
        ...createHostRecord("a", "a.lan"),
        preparationCommands: [
          {
            kind: "command",
            cmd: "ssh -G -T -- a.lan",
            label: "ssh config",
            toolCall: undefined,
            output: undefined,
          },
          {
            kind: "command",
            cmd: String.raw`printf '%s\n' "$HOME"`,
            label: "home directory",
            toolCall: undefined,
            output: undefined,
          },
        ],
        failure: {
          kind: "preparation",
          error: new Error("Host key verification failed."),
          hints: [{ kind: "unknownHostKey", target: "a.lan" }],
        },
      },
      "plan",
      2,
    )

    expect(hostBlock?.split("\n").slice(3)).toStrictEqual([
      "        commands:",
      "          $ <ssh config>",
      "          $ <home directory>",
      "        run 'ssh a.lan' once to check the host's key and save it",
    ])
  })

  it("should show the error from steps run at once under the step that was running", async () => {
    expect(await formatBlock(runStepsAtOnce, "plan")).toBe(
      "a\n  ! failed: (ensure) First\n      'ensure' can't run while ensure step 'First' is running",
    )
  })

  it("should show a failure the script caught under the step it happened in", async () => {
    expect(await formatBlock(catchFailedExec, "apply")).toBe(
      [
        "a",
        "  ! failed: (ensure) Make marker",
        "      failed to run 'exit 1' -> exited with code 1",
        "        got:  exit code 1",
        "        want: exit code 0",
      ].join("\n"),
    )
  })

  it("should show a nested step's failure once, under the outer step", async () => {
    expect(await formatBlock(nestStep, "apply")).toBe(
      "a\n  ! failed: (ensure) Outer\n      failed to run the fix -> 'ensure' can't run while ensure step 'Outer' is running",
    )
  })
})

/** Formats the block of an apply whose step failed verification, as the lines under the error. */
const formatFailedCheck = async <T extends WantOf<T>>(options: EnsureOptions<T>) => {
  const hostBlock = await formatBlock(async (h) => {
    await h.ensure("Make it", options)
  }, "apply")
  return hostBlock?.split("\n").slice(3)
}

const numberedLines = (prefix: string) => Array.from({ length: 20_000 }, (_, index) => `${prefix}${index}`)

describe("renderHostBlock for a step that would change a string", () => {
  it("should show got and want under the step for a single-line value", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Start Sonarr", { want: "active", check: "echo inactive", fix: "true" })
    }, "plan")

    expect(hostBlock).toBe(
      ["a", "  ~ change: (ensure) Start Sonarr", "      got:  inactive", "      want: active"].join("\n"),
    )
  })

  it("should show only the lines that differ, as got and want, for a multi-line value", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Write the config", { want: "a\nB\nc", check: String.raw`printf 'a\nb\nc\n'`, fix: "true" })
    }, "plan")

    expect(hostBlock).toBe(["a", "  ~ change: (ensure) Write the config", "      got:  b", "      want: B"].join("\n"))
  })

  it("should line up each differing line under the first, and show an empty want as a marker", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Upgrade packages", { want: "", check: String.raw`printf 'fd\nripgrep\n'`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      got:  fd", "            ripgrep", "      want: ''"])
  })

  it("should leave out the row of a side whose lines are all in the other", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Install packages", { want: "fd\njq\nripgrep", check: String.raw`printf 'fd\njq\n'`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      want: ripgrep"])
  })

  it("should show a differing empty line as a marker", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Write the config", { want: "a\nb", check: String.raw`printf 'a\n\nb\n'`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      got: ''"])
  })

  it("should quote a value with whitespace at either end, and only that value", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Start Sonarr", { want: "active", check: "printf 'active '", fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      got:  'active '", "      want: active"])
  })

  it("should quote a line of only whitespace", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Write the config", { want: "a\nb", check: String.raw`printf 'a\n  \nb\n'`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      got: '  '"])
  })

  it("should show a note for more than 10 differing lines, and every line with --verbose", async () => {
    const lines = Array.from({ length: 11 }, (_, index) => `pkg${index}`)
    const upgrade = async (h: Host) => {
      await h.ensure("Upgrade packages", { want: "", check: `printf '%s\\n' ${lines.join(" ")}`, fix: "true" })
    }

    const hostBlock = await formatBlock(upgrade, "plan")
    const verboseLines = (await formatVerboseBlock(upgrade))?.split("\n").slice(2)

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      11 lines differ, run with --verbose to see them"])
    expect([verboseLines?.length, verboseLines?.at(-1)]).toStrictEqual([12, "      want: ''"])
  })

  it("should show a note when the lines take too long to compare", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Write the config", {
        want: numberedLines("b").join("\n"),
        // Print the lines with `awk`, because BusyBox's `seq` has no `-f`.
        check: "awk 'BEGIN { for (i = 0; i < 20000; i++) print \"a\" i }'",
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      values took too long to compare, run with -vv to see them",
    ])
  })
})

describe("renderHostBlock for a step that would change a list", () => {
  it("should show a reorder as the item leaving one place and arriving in another", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Set the search domains", {
        want: ["lan", "home.arpa"],
        check: String.raw`printf 'home.arpa\nlan\n'`,
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      ──────────",
      "      -home.arpa",
      "       lan",
      "      +home.arpa",
      "      ──────────",
    ])
  })

  it("should show an added and a removed item, each with one unchanged item around it", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Set the items", {
        want: ["a", "b", "new", "c", "d", "f"],
        check: String.raw`printf 'a\nb\nc\nd\ne\nf\n'`,
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      ────",
      "       b",
      "      +new",
      "       c",
      "       d",
      "      -e",
      "       f",
      "      ────",
    ])
  })

  it("should split changes far apart into hunks, with a rule between them", async () => {
    const items = Array.from({ length: 12 }, (_, index) => `i${index}`)
    const wantItems = items.with(1, "I1").with(10, "I10")
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Set the items", { want: wantItems, check: `printf '%s\\n' ${items.join(" ")}`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      ────",
      "       i0",
      "      -i1",
      "      +I1",
      "       i2",
      "      ────",
      "       i9",
      "      -i10",
      "      +I10",
      "       i11",
      "      ────",
    ])
  })

  it("should show each item by the value rules, like an empty item and one with a trailing space", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Set the items", {
        want: ["a", "", "b"],
        check: async ({ read }) => [await read("echo a"), "b "],
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      ─────",
      "       a",
      "      -'b '",
      "      +''",
      "      +b",
      "      ─────",
    ])
  })

  it("should show a note for a diff longer than 10 lines, and the full diff with --verbose", async () => {
    const items = Array.from({ length: 10 }, (_, index) => `pkg${index}`)
    const upgrade = async (h: Host) => {
      await h.ensure("Upgrade packages", { want: ["new"], check: `printf '%s\\n' ${items.join(" ")}`, fix: "true" })
    }

    const hostBlock = await formatBlock(upgrade, "plan")
    const verboseLines = (await formatVerboseBlock(upgrade))?.split("\n").slice(2)

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      long diff (11 lines), run with --verbose to see it"])
    expect([verboseLines?.length, verboseLines?.[1]]).toStrictEqual([13, "      -pkg0"])
  })
})

// Read `key=value` lines into a record, the shape a record check returns.
const readRecord = async (read: Exec, lines: string) =>
  Object.fromEntries(
    (await read(`printf '%s\\n' ${lines}`)).split("\n").map((line) => {
      const [key = "", value = ""] = line.split("=")
      return [key, value] as const
    }),
  )

describe("renderHostBlock for a dir step", () => {
  it("should name the step by its path, with an exists row", async () => {
    const dirPath = path.join(await makeTempDir(), "made")
    const makeDir = async (h: Host) => {
      await h.dir(dirPath)
    }

    expect(await formatBlock(makeDir, "plan")).toBe(
      ["a", `  ~ change: (dir) ${dirPath}`, "      exists: false -> true"].join("\n"),
    )
  })

  it("should show a row for each attribute that differs, and (none) for a missing directory", async () => {
    const directory = await makeTempDir()
    await chmod(directory, 0o700)
    const missingPath = path.join(directory, "made")
    const makeDirs = async (h: Host) => {
      await h.dir(directory, { mode: "750" })
      await h.dir(missingPath, { mode: "750", group: "web" })
    }

    expect(await formatBlock(makeDirs, "plan")).toBe(
      [
        "a",
        `  ~ change: (dir) ${directory}`,
        "      mode: rwx------ (700) -> rwxr-x--- (750)",
        `  ~ change: (dir) ${missingPath}`,
        "      exists: false -> true",
        "      mode:   (none) -> rwxr-x--- (750)",
        "      group:  (none) -> web",
      ].join("\n"),
    )
  })

  it("should list its labeled commands from -vv", async () => {
    const dirPath = path.join(await makeTempDir(), "made")
    const makeDir = async (h: Host) => {
      await h.dir(dirPath)
    }

    expect(renderRecord(await runNamedHost("a", makeDir, "apply"), "apply", 2)).toBe(
      [
        "a",
        `  ~ change: (dir) ${dirPath}`,
        "      exists: false -> true",
        "      commands:",
        "        check:",
        "          $ <directory details script>",
        "        fix:",
        "          $ <directory write script>",
        "        verify:",
        "          $ <directory details script>",
      ].join("\n"),
    )
  })
})

describe("renderHostBlock for a step that would change a set", () => {
  it("should show missing items, then extra ones, each in the order its side lists them", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Install packages", {
        want: new Set(["jq", "fd", "rg"]),
        check: String.raw`printf 'zsh\nfd\nbat\n'`,
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      missing: jq",
      "               rg",
      "      extra:   zsh",
      "               bat",
    ])
  })

  it("should show a missing and an extra item that are different secrets, though both mask to [MASKED]", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Install tokens", {
        want: new Set(["tok-wanted"]),
        check: 'printf %s "$OLD"',
        fix: "true",
        secretEnv: { NEW: "tok-wanted", OLD: "tok-old" },
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      missing: [MASKED]", "      extra:   [MASKED]"])
  })

  it("should leave out the row of a side with no items", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Install packages", {
        want: new Set(["fd"]),
        check: String.raw`printf 'fd\nrg\nzsh\n'`,
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      extra: rg", "             zsh"])
  })

  it("should leave out the extra row when the check found only what want has", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Install packages", { want: new Set(["fd", "rg"]), check: "echo fd", fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      missing: rg"])
  })

  it("should show each item by the value rules, like an item with a trailing space quoted", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Install packages", { want: new Set(["fd"]), check: String.raw`printf 'fd \n'`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      missing: fd", "      extra:   'fd '"])
  })

  it("should show a note for more than 10 differing items, and every item with --verbose", async () => {
    const items = Array.from({ length: 10 }, (_, index) => `pkg${index}`)
    const upgrade = async (h: Host) => {
      await h.ensure("Upgrade packages", {
        want: new Set(["new"]),
        check: `printf '%s\\n' ${items.join(" ")}`,
        fix: "true",
      })
    }

    const hostBlock = await formatBlock(upgrade, "plan")
    const verboseLines = (await formatVerboseBlock(upgrade))?.split("\n").slice(2)

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      11 items differ, run with --verbose to see them"])
    expect([verboseLines?.length, verboseLines?.[0], verboseLines?.[1]]).toStrictEqual([
      11,
      "      missing: new",
      "      extra:   pkg0",
    ])
  })
})

/** Returns the rows a record `want` shows against a check that returns `got`. */
const formatRecordRows = async (want: Want, got: unknown) =>
  (
    await formatBlock(async (h) => {
      await h.ensure("Configure the app", { want, check: () => castInvalid(got), fix: "true" })
    }, "plan")
  )
    ?.split("\n")
    .slice(2)

describe("renderHostBlock for a step with an empty want", () => {
  it("should show what the check found against an empty list, with no diff marks", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Upgrade packages", { want: [], check: String.raw`printf 'fd\nrg\n'`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      found: fd", "             rg"])
  })

  it("should show what the check found against an empty set the same way", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Upgrade packages", { want: new Set(), check: String.raw`printf 'fd\nrg\n'`, fix: "true" })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      found: fd", "             rg"])
  })

  it("should show each line the check gave against an empty set, even a duplicate or two secrets", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Rotate tokens", {
        want: new Set(),
        check: String.raw`printf 'fd\nfd\n%s\n%s\n' "$OLD" "$OLDER"`,
        fix: "true",
        secretEnv: { OLD: "tok-old", OLDER: "tok-older" },
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      found: fd",
      "             fd",
      "             [MASKED]",
      "             [MASKED]",
    ])
  })

  it("should show each found item by the value rules, like an empty one", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Upgrade packages", {
        want: [],
        check: async ({ read }) => ["", await read("echo rg")],
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      found: ''", "             rg"])
  })

  it("should show what the check found against an empty record as its keys under a heading", async () => {
    const rows = await formatRecordRows({}, { typescript: "5.9.2", port: 8080, env: { TZ: "UTC" } })

    expect(rows).toStrictEqual([
      "      found:",
      "        typescript: 5.9.2",
      "        port:       8080",
      '        env:        {"TZ":"UTC"}',
    ])
  })

  it("should show a note for more than 10 found items, and every item with --verbose", async () => {
    const items = Array.from({ length: 11 }, (_, index) => `pkg${index}`)
    const upgrade = async (h: Host) => {
      await h.ensure("Upgrade packages", { want: [], check: `printf '%s\\n' ${items.join(" ")}`, fix: "true" })
    }

    const hostBlock = await formatBlock(upgrade, "plan")
    const verboseLines = (await formatVerboseBlock(upgrade))?.split("\n").slice(2)

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      11 items found, run with --verbose to see them"])
    expect([verboseLines?.length, verboseLines?.[0]]).toStrictEqual([11, "      found: pkg0"])
  })

  it("should show a note for more than 10 lines of found keys, which counts the keys", async () => {
    const got = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`key${index}`, index]))
    const rows = await formatRecordRows({}, got)

    expect(rows).toStrictEqual(["      10 keys found, run with --verbose to see them"])
  })
})

describe("renderHostBlock for a step that would change a record", () => {
  it("should show a row per key that differs, in want's order, then the extra keys, with (none) for an absent side", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Sync versions", {
        want: { zx: "8.8.1", pnpm: "11.2.0", fd: "10.0.0" },
        check: async ({ read }) => readRecord(read, "typescript=5.9.2 pnpm=11.1.0 fd=10.0.0"),
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      zx:         (none) -> 8.8.1",
      "      pnpm:       11.1.0 -> 11.2.0",
      "      typescript: 5.9.2 -> (none)",
    ])
  })

  it("should show a value that differs only in secrets, though both sides mask to [MASKED]", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Set the tokens", {
        want: { token: "tok-wanted", auth: { token: "tok-wanted" } },
        check: async ({ read }) => {
          const token = await read('printf %s "$OLD"')
          return { token, auth: { token } }
        },
        fix: "true",
        secretEnv: { NEW: "tok-wanted", OLD: "tok-old" },
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      token: [MASKED] -> [MASKED]",
      "      auth:",
      "        token: [MASKED] -> [MASKED]",
    ])
  })

  it("should show numbers and booleans in a record's rows", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Configure the server", {
        want: { port: 8080, enabled: true },
        check: async ({ read }) => ({
          port: Number(await read("echo 80")),
          enabled: (await read("echo no")) === "yes",
        }),
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      port:    80 -> 8080", "      enabled: false -> true"])
  })

  it("should show a note for more than 10 differing keys, and every key with --verbose", async () => {
    const want = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`key${index}`, "new"]))
    const sync = async (h: Host) => {
      await h.ensure("Sync versions", { want, check: async ({ read }) => readRecord(read, "other=1"), fix: "true" })
    }

    const hostBlock = await formatBlock(sync, "plan")
    const verboseLines = (await formatVerboseBlock(sync))?.split("\n").slice(2)

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      11 values differ, run with --verbose to see them"])
    expect([verboseLines?.length, verboseLines?.at(-1)]).toStrictEqual([11, "      other: 1 -> (none)"])
  })

  it("should show a nested record's keys under a heading, each level lined up on its own", async () => {
    const rows = await formatRecordRows(
      { image: "sonarr:4.0.15", env: { TZ: "America/New_York", PUID: 1000 }, labels: { "traefik.enable": true } },
      { image: "sonarr:4.0.14", env: { TZ: "UTC" } },
    )

    expect(rows).toStrictEqual([
      "      image: sonarr:4.0.14 -> sonarr:4.0.15",
      "      env:",
      "        TZ:   UTC -> America/New_York",
      "        PUID: (none) -> 1000",
      "      labels:",
      "        traefik.enable: (none) -> true",
    ])
  })

  it("should show a heading per level for one deep change", async () => {
    const rows = await formatRecordRows({ a: { b: { c: 1 } }, d: "same" }, { a: { b: { c: 2 } }, d: "same" })

    expect(rows).toStrictEqual(["      a:", "        b:", "          c: 2 -> 1"])
  })

  it("should leave a heading out of the column the other rows line up in", async () => {
    const rows = await formatRecordRows({ environment: { TZ: "UTC" }, id: 1 }, { environment: { TZ: "GMT" }, id: 2 })

    expect(rows).toStrictEqual(["      environment:", "        TZ: GMT -> UTC", "      id: 2 -> 1"])
  })

  it("should show a nested record's keys in want's order, then the extra ones", async () => {
    const rows = await formatRecordRows({ env: { b: "1", c: "3" } }, { env: { a: "x", b: "2" } })

    expect(rows).toStrictEqual(["      env:", "        b: 2 -> 1", "        c: (none) -> 3", "        a: x -> (none)"])
  })

  it("should show each of the host's keys under a key only the host has, at every depth", async () => {
    const rows = await formatRecordRows(
      { image: "caddy:2.9" },
      { image: "caddy:2.8", logging: { level: "debug", file: { path: "/var/log/caddy" } } },
    )

    expect(rows).toStrictEqual([
      "      image: caddy:2.8 -> caddy:2.9",
      "      logging:",
      "        level: debug -> (none)",
      "        file:",
      "          path: /var/log/caddy -> (none)",
    ])
  })

  it("should show two kinds of value at one key, null, and an empty record on one row each", async () => {
    // oxlint-disable-next-line unicorn/no-null - a record want can hold null
    const rows = await formatRecordRows({ a: { b: "1" }, c: null, d: {} }, { a: "1", c: { x: 1 } })

    expect(rows).toStrictEqual(['      a: 1 -> {"b":"1"}', '      c: {"x":1} -> null', "      d: (none) -> {}"])
  })

  it("should show an empty key and one with whitespace at its edge by the string rules", async () => {
    const rows = await formatRecordRows({ "": "a", " padded ": 1 }, {})

    expect(rows).toStrictEqual(["      '':         (none) -> a", "      ' padded ': (none) -> 1"])
  })

  it("should count a nested record's lines toward the limit, and each of its keys toward the note", async () => {
    const env = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`KEY${index}`, "new"]))
    const sync = async (h: Host) => {
      await h.ensure("Set the env", { want: { env }, check: () => castInvalid({ env: {} }), fix: "true" })
    }

    const hostBlock = await formatBlock(sync, "plan")
    const verboseLines = (await formatVerboseBlock(sync))?.split("\n").slice(2)

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      10 values differ, run with --verbose to see them"])
    expect([verboseLines?.length, verboseLines?.[0], verboseLines?.[1]]).toStrictEqual([
      11,
      "      env:",
      "        KEY0: (none) -> new",
    ])
  })

  it("should count the keys of every nested record toward the note", async () => {
    const brew = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`formula${index}`, "2.0"]))
    const cask = Object.fromEntries(Array.from({ length: 3 }, (_, index) => [`cask${index}`, "2.0"]))
    const rows = await formatRecordRows({ brew, cask }, { brew: {}, cask: {} })

    expect(rows).toStrictEqual(["      9 values differ, run with --verbose to see them"])
  })
})

describe("renderHostBlock for a step that would change a nested list or set", () => {
  it("should show a nested list's diff under its key, with no rule around it", async () => {
    const rows = await formatRecordRows(
      { image: "sonarr:4.0.15", ports: ["80:80", "8990:8989"] },
      { image: "sonarr:4.0.14", ports: ["80:80", "8989:8989"] },
    )

    expect(rows).toStrictEqual([
      "      image: sonarr:4.0.14 -> sonarr:4.0.15",
      "      ports:",
      "         80:80",
      "        -8989:8989",
      "        +8990:8989",
    ])
  })

  it("should show a reorder and an insert in a nested list", async () => {
    const rows = await formatRecordRows({ order: ["a", "b", "c", "new"] }, { order: ["b", "a", "c"] })

    expect(rows).toStrictEqual(["      order:", "        -b", "         a", "        +b", "         c", "        +new"])
  })

  it("should split far-apart changes in a nested list into hunks, with a rule only between them", async () => {
    const items = Array.from({ length: 12 }, (_, index) => `i${index}`)
    const rows = await formatRecordRows({ items: items.with(1, "I1").with(10, "I10") }, { items })

    expect(rows).toStrictEqual([
      "      items:",
      "         i0",
      "        -i1",
      "        +I1",
      "         i2",
      "        ────",
      "         i9",
      "        -i10",
      "        +I10",
      "         i11",
    ])
  })

  it("should show a changed object in a nested list as one line on each side", async () => {
    const rows = await formatRecordRows(
      {
        rules: [
          { port: 80, allow: true },
          { port: 443, allow: true },
        ],
      },
      {
        rules: [
          { port: 80, allow: true },
          { port: 443, allow: false },
        ],
      },
    )

    expect(rows).toStrictEqual([
      "      rules:",
      '         {"port":80,"allow":true}',
      '        -{"port":443,"allow":false}',
      '        +{"port":443,"allow":true}',
    ])
  })

  it("should show a nested set's missing and extra items under its key", async () => {
    const rows = await formatRecordRows(
      { packages: { formula: new Set(["fd", "jq"]), cask: new Set(["signal"]) } },
      { packages: { formula: new Set(["jq", "rg"]), cask: new Set(["signal"]) } },
    )

    expect(rows).toStrictEqual([
      "      packages:",
      "        formula:",
      "          missing: fd",
      "          extra:   rg",
    ])
  })

  it("should show a list or a set that only one side has as all added or removed items", async () => {
    const rows = await formatRecordRows({ tags: ["web", "media"] }, { groups: new Set([1000, 1001]) })

    expect(rows).toStrictEqual([
      "      tags:",
      "        +web",
      "        +media",
      "      groups:",
      "        extra: 1000",
      "               1001",
    ])
  })

  it("should show a set against a list, and an empty list or set against an absent side, on one row", async () => {
    const rows = await formatRecordRows({ a: new Set(["x"]), b: [], c: new Set() }, { a: ["x"] })

    expect(rows).toStrictEqual(['      a: ["x"] -> Set ["x"]', "      b: (none) -> []", "      c: (none) -> Set []"])
  })

  it("should show a set inside a nested list's item as Set and its items", async () => {
    const rows = await formatRecordRows(
      { users: [{ name: "alice", groups: new Set(["wheel"]) }] },
      { users: [{ name: "alice", groups: new Set(["staff"]) }] },
    )

    expect(rows).toStrictEqual([
      "      users:",
      '        -{"name":"alice","groups":Set ["staff"]}',
      '        +{"name":"alice","groups":Set ["wheel"]}',
    ])
  })

  it("should count a nested list's added and removed items toward the note", async () => {
    const ports = Array.from({ length: 10 }, (_, index) => `${8000 + index}:80`)
    const sync = async (h: Host) => {
      await h.ensure("Set the ports", { want: { ports }, check: () => castInvalid({ ports: [] }), fix: "true" })
    }

    const hostBlock = await formatBlock(sync, "plan")
    const verboseLines = (await formatVerboseBlock(sync))?.split("\n").slice(2)

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      10 values differ, run with --verbose to see them"])
    expect([verboseLines?.length, verboseLines?.[0], verboseLines?.[1]]).toStrictEqual([
      11,
      "      ports:",
      "        +8000:80",
    ])
  })

  it("should count a nested set's items toward the note", async () => {
    const packages = new Set(Array.from({ length: 10 }, (_, index) => `pkg${index}`))
    const sync = async (h: Host) => {
      await h.ensure("Install packages", {
        want: { packages },
        check: () => castInvalid({ packages: new Set() }),
        fix: "true",
      })
    }

    const hostBlock = await formatBlock(sync, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      10 values differ, run with --verbose to see them"])
  })
})

describe("renderHostBlock for a file step", () => {
  it("should show a file's diff and each attribute that changes, old value to new", async () => {
    const filePath = path.join(await makeTempDir(), "app.conf")
    await bun.write(filePath, "port = 8080\nworkers = 4\n")
    await chmod(filePath, 0o600)
    const hostBlock = await formatBlock(async (h) => {
      await h.file(filePath, "port = 8080\nworkers = 8\n", { mode: "644" })
    }, "plan")

    expect(hostBlock).toBe(
      [
        "a",
        `  ~ change: (file) ${filePath}`,
        `      ${"─".repeat(14)}`,
        "      1  port = 8080",
        "        -workers = 4",
        "      2 +workers = 8",
        `      ${"─".repeat(14)}`,
        "      mode: rw------- (600) -> rw-r--r-- (644)",
      ].join("\n"),
    )
  })

  it("should number lines by want, leave removed lines unnumbered, and rule off each hunk", async () => {
    const lines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`)
    const wanted = [...lines.slice(0, -1), "line twenty"]
    wanted[0] = "line one"
    const filePath = path.join(await makeTempDir(), "app.conf")
    await bun.write(filePath, `${lines.join("\n")}\n`)
    const hostBlock = await formatBlock(async (h) => {
      await h.file(filePath, `${wanted.join("\n")}\n`)
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      `      ${"─".repeat(15)}`,
      "         -line 1",
      "       1 +line one",
      "       2  line 2",
      `      ${"─".repeat(15)}`,
      "      19  line 19",
      "         -line 20",
      "      20 +line twenty",
      `      ${"─".repeat(15)}`,
    ])
  })

  it.each([
    ["padded to three digits", "044", "---r--r-- (044)"],
    ["with the special bits and execute", "7755", "rwsr-sr-t (7755)"],
    ["with the special bits and no execute", "5644", "rwSr--r-T (5644)"],
  ] as const)("should show a mode in both notations: %s", async (_, mode, expected) => {
    const filePath = path.join(await makeTempDir(), "app.conf")
    await bun.write(filePath, "a\n")
    await chmod(filePath, 0o644)
    const hostBlock = await formatBlock(async (h) => {
      await h.file(filePath, "a\n", { mode })
    }, "plan")

    expect(hostBlock).toContain(`mode: rw-r--r-- (644) -> ${expected}`)
  })

  it("should show a user and a group given as ids", async () => {
    const filePath = path.join(await makeTempDir(), "app.conf")
    await bun.write(filePath, "a\n")
    const { uid, gid } = await stat(filePath)
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.file(filePath, "a\n", { user: uid + 1, group: gid + 1, sudo: true })
    const hostBlock = renderRecord(hostSession.hostRecord, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      `      user:  ${uid} -> ${uid + 1}`,
      `      group: ${gid} -> ${gid + 1}`,
    ])
  })

  it("should show a new link and a warning for a missing target", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "target")
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, target)
    }, "plan")

    expect(hostBlock).toBe(
      [
        "a",
        `  ~ change: (link) ${linkPath}`,
        `      target: new link to ${target}`,
        `      warning: nothing exists at target -> ${target}`,
      ].join("\n"),
    )
  })

  it("should show a warning a link found before and after its fix once, and count it once", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "target")
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.link(linkPath, target)
      },
      "apply",
    )

    expect([renderRecord(hostRecord, "apply"), renderRecordsSummary([hostRecord], "apply")]).toStrictEqual([
      [
        "a",
        `  ~ change: (link) ${linkPath}`,
        `      target: new link to ${target}`,
        `      warning: nothing exists at target -> ${target}`,
      ].join("\n"),
      "a   1 change, 1 warning",
    ])
  })

  it("should show each distinct step warning once, in the order it was found, and count each once", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "target")
    const otherTarget = path.join(directory, "other")
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.link(linkPath, target)
      },
      "plan",
    )
    const [stepRecord] = getFinishedStepRecords(hostRecord)
    stepRecord?.warnings.push({ kind: "missingTarget", target }, { kind: "missingTarget", target: otherTarget })

    expect([renderRecord(hostRecord, "plan"), renderRecordsSummary([hostRecord], "plan")]).toStrictEqual([
      [
        "a",
        `  ~ change: (link) ${linkPath}`,
        `      target: new link to ${target}`,
        `      warning: nothing exists at target -> ${target}`,
        `      warning: nothing exists at target -> ${otherTarget}`,
      ].join("\n"),
      "Steps after a change were checked without that change, so apply may differ.\n\na   1 change, 2 warnings",
    ])
  })

  it("should show a link's new target, with no warning when the target exists", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    await symlink("/old", linkPath)
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, directory)
    }, "plan")

    expect(hostBlock).toBe(["a", `  ~ change: (link) ${linkPath}`, `      target: /old -> ${directory}`].join("\n"))
  })

  it("should quote a missing target with whitespace at either end, in its row and its warning", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "target ")
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, target)
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      `      target: new link to '${target}'`,
      `      warning: nothing exists at target -> '${target}'`,
    ])
  })

  it("should quote a link target with whitespace at either end", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    await symlink("/old ", linkPath)
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, directory)
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([`      target: '/old ' -> ${directory}`])
  })

  it.each([
    ["a file", "replaces a file, with a link to", async (filePath: string) => bun.write(filePath, "a\n")],
    ["an empty directory", "replaces an empty directory, with a link to", async (filePath: string) => mkdir(filePath)],
  ])("should show that a forced link replaces %s", async (_, words, createExisting) => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    await createExisting(linkPath)
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, directory, { force: true })
    }, "plan")

    expect(hostBlock).toBe(["a", `  ~ change: (link) ${linkPath}`, `      target: ${words} ${directory}`].join("\n"))
  })

  it("should line up a link's target with its owner rows", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    await symlink("/old", linkPath)
    const { uid } = await lstat(linkPath)
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.link(linkPath, directory, { user: uid + 1, sudo: true })
    const hostBlock = renderRecord(hostSession.hostRecord, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      `      target: /old -> ${directory}`,
      `      user:   ${uid} -> ${uid + 1}`,
    ])
  })

  it("should show a change to only a link's target mode, in both notations", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "target")
    await bun.write(target, "a\n")
    await chmod(target, 0o644)
    await symlink(target, linkPath)
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, target, { targetAttributes: { mode: "600" } })
    }, "plan")

    expect(hostBlock).toBe(
      ["a", `  ~ change: (link) ${linkPath}`, "      target mode: rw-r--r-- (644) -> rw------- (600)"].join("\n"),
    )
  })

  it("should show a link's target mode after its target, lined up", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "target")
    await bun.write(target, "a\n")
    await chmod(target, 0o644)
    await symlink("/old", linkPath)
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, target, { targetAttributes: { mode: "600" } })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      `      target:      /old -> ${target}`,
      "      target mode: rw-r--r-- (644) -> rw------- (600)",
    ])
  })

  it("should show a link's target user with its prefix", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "target")
    await bun.write(target, "a\n")
    await symlink(target, linkPath)
    const { uid } = await stat(target)
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.link(linkPath, target, { sudo: true, targetAttributes: { user: uid + 1 } })
    const hostBlock = renderRecord(hostSession.hostRecord, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([`      target user: ${uid} -> ${uid + 1}`])
  })

  it("should describe a new file's content as new, with its size", async () => {
    const filePath = path.join(await makeTempDir(), "app.conf")
    const hostBlock = await formatBlock(async (h) => {
      await h.file(filePath, "a".repeat(2048))
    }, "plan")

    expect(hostBlock).toBe(["a", `  ~ change: (file) ${filePath}`, "      content: new file, 2.05 kB"].join("\n"))
  })

  it("should spell out a size under 1 kB in bytes", async () => {
    const filePath = path.join(await makeTempDir(), "app.conf")
    const hostBlock = await formatBlock(async (h) => {
      await h.file(filePath, "a")
      await h.file(`${filePath}.new`, "abc")
    }, "plan")

    expect(hostBlock).toBe(
      [
        "a",
        `  ~ change: (file) ${filePath}`,
        "      content: new file, 1 byte",
        `  ~ change: (file) ${filePath}.new`,
        "      content: new file, 3 bytes",
      ].join("\n"),
    )
  })
})

describe("renderHostBlock for a step whose verification failed", () => {
  it("should show the exit codes when a want: false check still exits 0", async () => {
    expect(await formatFailedCheck({ want: false, check: "true", fix: "true" })).toStrictEqual([
      "        got:  exit code 0",
      "        want: a non-zero exit code",
    ])
  })

  it("should show the booleans a function check compared", async () => {
    const lines = await formatFailedCheck({
      want: true,
      check: async ({ read }) => (await read("true")) === "yes",
      fix: "true",
    })

    expect(lines).toStrictEqual(["        got:  false", "        want: true"])
  })

  it("should show both values of a string check", async () => {
    expect(await formatFailedCheck({ want: "v2", check: "echo v1", fix: "true" })).toStrictEqual([
      "        got:  v1",
      "        want: v2",
    ])
  })

  it("should show an empty value as a marker", async () => {
    expect(await formatFailedCheck({ want: "v2", check: "true", fix: "true" })).toStrictEqual([
      "        got:  ''",
      "        want: v2",
    ])
  })

  it("should show stderr when a string check exits non-zero", async () => {
    const lines = await formatFailedCheck({ want: "v2", check: "echo v1; echo oops >&2; exit 3", fix: "true" })

    expect(lines).toStrictEqual([
      "        got:     v1",
      "        want:    v2",
      "        command: echo v1; echo oops >&2; exit 3",
      "        stderr:  oops",
    ])
  })

  it("should line up a multi-line stderr under its first line", async () => {
    const lines = await formatFailedCheck({ want: true, check: "echo one >&2; echo two >&2; false", fix: "true" })

    expect(lines).toStrictEqual([
      "        got:     exit code 1",
      "        want:    exit code 0",
      "        command: echo one >&2; echo two >&2; false",
      "        stderr:  one",
      "                 two",
    ])
  })

  it("should leave the empty lines out of a multi-line stderr", async () => {
    const lines = await formatFailedCheck({
      want: true,
      check: "echo one >&2; echo >&2; echo two >&2; false",
      fix: "true",
    })

    expect(lines).toStrictEqual([
      "        got:     exit code 1",
      "        want:    exit code 0",
      "        command: echo one >&2; echo >&2; echo two >&2; false",
      "        stderr:  one",
      "                 two",
    ])
  })

  it("should show a multi-line value's differing lines lined up with its stderr", async () => {
    const check = String.raw`printf 'a\nb\n'; echo warn >&2`
    const lines = await formatFailedCheck({ want: "a\nc", check, fix: "true" })

    expect(lines).toStrictEqual([
      "        got:     b",
      "        want:    c",
      `        command: ${check}`,
      "        stderr:  warn",
    ])
  })
})

/** Applies `fn` on a host 'a', and returns the lines of its block after the failed step's status line. */
const formatFailureLines = async (fn: HostFunction, verbosity: Verbosity = 0) => {
  const hostRecord = await runNamedHost("a", fn, "apply")
  return renderRecord(hostRecord, "apply", verbosity)?.split("\n").slice(2)
}

const readNumbers = async (h: Host) => {
  await h.read("seq 17; echo oops >&2; exit 1")
}

describe("renderHostBlock for the output of a command that failed", () => {
  it("should show each stream under the error, without its empty lines", async () => {
    const lines = await formatFailureLines(async (h) => {
      await h.run("Pull", { after: "always", command: "echo one; echo; echo '  two'; echo oops >&2; exit 2" })
    })

    expect(lines).toStrictEqual([
      "      exited with code 2",
      "        stdout: one",
      "                  two",
      "        stderr: oops",
    ])
  })

  it("should show only the last state of a line that a progress bar writes over", async () => {
    const lines = await formatFailureLines(async (h) => {
      await h.read(String.raw`printf 'pull 10%%\rpull 90%%\r\ndenied\n' >&2; exit 1`)
    })

    expect(lines?.slice(1)).toStrictEqual(["        stderr: pull 90%", "                denied"])
  })

  it("should leave out a stream the command printed nothing to", async () => {
    const lines = await formatFailureLines(async (h) => {
      await h.read("echo 'bad config'; echo >&2; exit 1")
    })

    expect(lines?.slice(1)).toStrictEqual(["        stdout: bad config"])
  })

  it("should leave out terminal escape codes, and a line or a stream that holds nothing else", async () => {
    const lines = await formatFailureLines(async (h) => {
      await h.read(
        String.raw`printf '\033[?25l\n'; printf '\033[?25l\n\033[31mred\033[0m\npull 10%%\033[2K\rpull 90%%\n' >&2; exit 1`,
      )
    })

    expect(lines?.slice(1)).toStrictEqual(["        stderr: red", "                pull 90%"])
  })

  it("should show a stream's last 10 lines after a note, and all of them with --verbose", async () => {
    const lines = await formatFailureLines(readNumbers)
    const verboseLines = await formatFailureLines(readNumbers, 1)

    expect(lines?.slice(1, 3)).toStrictEqual([
      "        stdout: 7 earlier lines, run with --verbose to see them",
      "                8",
    ])
    expect(lines?.slice(-2)).toStrictEqual(["                17", "        stderr: oops"])
    expect(verboseLines?.slice(1, 3)).toStrictEqual(["        stdout: 1", "                2"])
  })

  it("should show a secret in either stream as [MASKED]", async () => {
    const lines = await formatFailureLines(async (h) => {
      await h.run("Log in", {
        after: "always",
        command: 'echo "out $TOKEN"; echo "err $TOKEN" >&2; exit 1',
        secretEnv: { TOKEN: "s3cret-value" },
      })
    })

    expect(lines?.slice(1)).toStrictEqual(["        stdout: out [MASKED]", "        stderr: err [MASKED]"])
  })

  it("should leave out the stdout of a command tsinfra wrote, like the one that runs validate", async () => {
    const filePath = path.join(await makeTempDir(), "app.conf")
    const lines = await formatFailureLines(async (h) => {
      await h.file(filePath, "a\n", { validate: () => "echo 'line 1: bad option'; exit 3" })
    })

    expect(lines).toStrictEqual([
      `      failed to run the fix -> failed to write '${filePath}' -> the validate command 'echo 'line 1: bad option'; exit 3' failed -> exited with code 3`,
      "        stderr: line 1: bad option",
    ])
  })

  it("should show the check's output when a command the script caught printed nothing", async () => {
    const check = "echo 'the app is disabled' >&2; false"
    const lines = await formatFailureLines(async (h) => {
      await h.ensure("Make it", {
        want: true,
        check,
        fix: async ({ exec }) => {
          await attempt(async () => exec("exit 1"))
        },
      })
    })

    expect(lines?.slice(3)).toStrictEqual([`        command: ${check}`, "        stderr:  the app is disabled"])
  })

  it("should show the output of a command the script caught once, not again with the fix's command", async () => {
    const lines = await formatFailureLines(async (h) => {
      await h.ensure("Make it", {
        want: true,
        check: "false",
        fix: async ({ exec }) => {
          await attempt(async () => exec("echo out; echo err >&2; exit 1"))
        },
      })
    })

    expect(lines?.slice(1)).toStrictEqual([
      "        stdout: out",
      "        stderr: err",
      "        got:    exit code 1",
      "        want:   exit code 0",
    ])
  })
})

const runNumbers = async (h: Host) => {
  await h.run("Count", { after: "always", command: "seq 17" })
}

describe("renderHostBlock for a run's output", () => {
  it("should show it under the run, with later lines under the first, and keep the empty lines between them", async () => {
    const block = await formatBlock(async (h) => {
      await h.run("Update", { after: "always", command: "echo one; echo; echo '  two'; echo progress >&2" })
    }, "apply")

    expect(block?.split("\n").map((line) => line.trimEnd())).toStrictEqual([
      "a",
      "  > always: (run) Update",
      "      output: one",
      "",
      "                two",
    ])
  })

  it("should show its last 10 lines after a note, and all of them with --verbose", async () => {
    const hostRecord = await runNamedHost("a", runNumbers, "apply")
    const lines = renderRecord(hostRecord, "apply")?.split("\n")
    const verboseLines = renderRecord(hostRecord, "apply", 1)?.split("\n")

    expect(lines?.slice(2, 4)).toStrictEqual([
      "      output: 7 earlier lines, run with --verbose to see them",
      "              8",
    ])
    expect(lines).toHaveLength(13)
    expect(verboseLines?.slice(2)).toHaveLength(17)
  })

  it("should show all of an output with exactly 10 lines", async () => {
    const block = await formatBlock(async (h) => {
      await h.run("Count", { after: "always", command: "seq 10" })
    }, "apply")
    const lines = block?.split("\n").slice(2)

    expect([lines?.length, lines?.[0]]).toStrictEqual([10, "      output: 1"])
  })

  it("should leave out terminal escape codes, and a first line that holds nothing else", async () => {
    const block = await formatBlock(async (h) => {
      await h.run("Update", {
        after: "always",
        command: String.raw`printf '\033[?25l\n\033[32mgreen\033[0m\npull 10%%\rpull 90%%\n\033[?25h'`,
      })
    }, "apply")

    expect(block?.split("\n").slice(2)).toStrictEqual(["      output: green", "              pull 90%"])
  })

  it("should show nothing for an output that holds only terminal escape codes", async () => {
    const block = await formatBlock(async (h) => {
      await h.run("Update", { after: "always", command: String.raw`printf '\033[?25l\033[?25h'` })
    }, "apply")

    expect(block?.split("\n")).toStrictEqual(["a", "  > always: (run) Update"])
  })

  it("should show it under the error of a run that failed", async () => {
    const lines = await formatFailureLines(async (h) => {
      await h.run("Update", {
        after: "always",
        command: async ({ exec }) => {
          await attempt(async () => exec("echo oops >&2; exit 1"))
          return "updated 2 packages"
        },
      })
    })

    expect(lines?.slice(1)).toStrictEqual(["        stderr: oops", "        output: updated 2 packages"])
  })
})

/**
 * Creates a session where every command writes to stderr, and `filePath` changes right after a write, so it still
 * differs.
 */
const createNoisySession = async (filePath: string) =>
  createWrappedSession("apply", (transport) => async (cmd) => {
    const output = await transport(`echo noise >&2\n${cmd}`)
    if (cmd.includes("mv -f")) await bun.write(filePath, "changed\n")
    return output
  })

describe("renderHostBlock for the output of a step whose verification failed", () => {
  const LAST_ATTEMPT_NOTE =
    "        some commands in the last verify attempt wrote to stderr, run with -vvv to see what they printed"
  const DURING_FIX_NOTE = "        some commands during the fix wrote to stderr, run with -vvv to see what they printed"

  it("should show nothing extra when no command wrote to stderr", async () => {
    const lines = await formatFailedCheck({ want: true, check: "false", fix: "true" })

    expect(lines).toStrictEqual(["        got:  exit code 1", "        want: exit code 0"])
  })

  it("should show the stderr of a check that exits 0", async () => {
    const check = "echo warn >&2"
    const lines = await formatFailedCheck({ want: "x", check, fix: "true" })

    expect(lines?.slice(-2)).toStrictEqual([`        command: ${check}`, "        stderr:  warn"])
  })

  it("should show a fix's stderr, then the check's, each with its command", async () => {
    const fix = "echo ignored >&2"
    const check = "echo warn >&2; false"
    const lines = await formatFailedCheck({ want: true, check, fix })

    expect(lines?.slice(2)).toStrictEqual([
      `        command: ${fix}`,
      "        stderr:  ignored",
      `        command: ${check}`,
      "        stderr:  warn",
    ])
  })

  it("should show the stdout of a fix, and of a check for a boolean want", async () => {
    const fix = "echo enabling"
    const check = "echo 'the app is disabled'; echo warn >&2; false"
    const lines = await formatFailedCheck({ want: true, check, fix })

    expect(lines?.slice(2)).toStrictEqual([
      `        command: ${fix}`,
      "        stdout:  enabling",
      `        command: ${check}`,
      "        stdout:  the app is disabled",
      "        stderr:  warn",
    ])
  })

  it("should leave out a check's stdout for any other want, because the values show what it found", async () => {
    const lines = await formatFailedCheck({
      want: { port: 80 },
      check: async ({ read }) => {
        await read("echo '{ \"port\": 81 }'")
        return { port: 81 }
      },
      fix: "true",
    })

    expect(lines).toStrictEqual(["        port: 81 -> 80"])
  })

  it("should show the stderr of a check function that runs one command", async () => {
    const cmd = "echo refused >&2; exit 7"
    const lines = await formatFailedCheck({
      want: true,
      check: async ({ inspect }) => (await inspect(cmd)).exitCode === 0,
      fix: "true",
    })

    expect(lines).toStrictEqual([
      "        got:     false",
      "        want:    true",
      `        command: ${cmd}`,
      "        stderr:  refused",
    ])
  })

  it("should show the note for a check function that runs several commands", async () => {
    const lines = await formatFailedCheck({
      want: true,
      check: async ({ inspect }) => {
        await inspect("echo warn >&2")
        await inspect("true")
        return false
      },
      fix: "true",
    })

    expect(lines).toStrictEqual(["        got:  false", "        want: true", LAST_ATTEMPT_NOTE])
  })

  it("should show nothing extra when several commands wrote no stderr", async () => {
    const lines = await formatFailedCheck({
      want: true,
      check: async ({ inspect }) => {
        await inspect("true")
        await inspect("true")
        return false
      },
      fix: "true",
    })

    expect(lines).toStrictEqual(["        got:  false", "        want: true"])
  })

  it("should leave the notes out with -vvv, where each command's stderr shows under it", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.ensure("Make it", {
          want: true,
          check: async ({ inspect }) => {
            await inspect("echo warn >&2")
            await inspect("true")
            return false
          },
          fix: "true",
        })
      },
      "apply",
    )

    expect(renderRecord(hostRecord, "apply", 2)).toContain("run with -vvv to see what they printed")

    const verboseBlock = renderRecord(hostRecord, "apply", 3)

    expect(verboseBlock).not.toContain("run with -vvv")
    expect(verboseBlock).toContain("stderr: warn")
  })

  it("should show a note for each phase that ran several commands", async () => {
    const lines = await formatFailedCheck({
      want: true,
      check: async ({ inspect }) => {
        await inspect("echo warn >&2")
        await inspect("true")
        return false
      },
      fix: async ({ exec }) => {
        await exec("echo warn >&2")
        await exec("true")
      },
    })

    expect(lines).toStrictEqual(["        got:  false", "        want: true", DURING_FIX_NOTE, LAST_ATTEMPT_NOTE])
  })

  it("should show a phase's stderr next to a note for the phase it can't explain", async () => {
    const fix = "echo ignored >&2"
    const lines = await formatFailedCheck({
      want: true,
      check: async ({ inspect }) => {
        await inspect("echo warn >&2")
        await inspect("true")
        return false
      },
      fix,
    })

    expect(lines?.slice(2)).toStrictEqual([`        command: ${fix}`, "        stderr:  ignored", LAST_ATTEMPT_NOTE])
  })

  it("should leave out the stderr from before the fix", async () => {
    const marker = path.join(await makeTempDir(), "marker")
    const lines = await formatFailedCheck({
      want: "new",
      check: `test -f '${marker}' || echo early >&2; echo old`,
      fix: `touch '${marker}'`,
    })

    expect(lines).toStrictEqual(["        got:  old", "        want: new"])
  })

  it("should leave out the stderr of commands tsinfra wrote itself", async () => {
    const filePath = path.join(await makeTempDir(), "app.conf")
    const hostSession = await createNoisySession(filePath)
    await attempt(async () => hostSession.host.file(filePath, "a\n"))

    const hostBlock = renderRecord(hostSession.hostRecord, "apply")

    expect(hostBlock).toContain("verification failed")
    expect(hostBlock).not.toContain("noise")
    expect(hostBlock).not.toContain("wrote to stderr")
  })
})

describe("renderHostBlock for a step that failed before it could compare again", () => {
  it.each([
    ["the fix failed", failFix],
    ["the compare after the fix failed", failSecondCompare],
  ])("should only show the error when %s", async (_, fn) => {
    const hostBlock = await formatBlock(fn, "apply")

    expect(hostBlock?.split("\n")).toHaveLength(3)
  })

  it.each([
    ["the fix failed", failFix],
    ["the compare after the fix failed", failSecondCompare],
  ])("should show the labelled values from before the fix with verbose when %s", async (_, fn) => {
    const hostRecord = await runNamedHost("a", fn, "apply")
    const lines = renderRecord(hostRecord, "apply", 1)?.split("\n").slice(3)

    expect(lines).toStrictEqual(["        values before the fix", "        got:  old", "        want: new"])
  })

  it("should show no details when the last compare was in sync, because a caught failure failed the step", async () => {
    const marker = path.join(await makeTempDir(), "marker")
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Make it", {
        want: true,
        check: `test -f '${marker}'`,
        fix: async ({ exec }) => {
          await exec(`touch '${marker}'`)
          await attempt(async () => exec("exit 1"))
        },
      })
    }, "apply")

    expect(hostBlock).toBe(
      ["a", "  ! failed: (ensure) Make it", "      failed to run 'exit 1' -> exited with code 1"].join("\n"),
    )
  })

  it("should leave the empty lines out of a multi-line error", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Make it", {
        want: true,
        check: "false",
        fix: () => {
          throw new Error("one\n\ntwo")
        },
      })
    }, "apply")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual(["      failed to run the fix -> one", "      two"])
  })
})

// Print sudo's own line for a missing password, because the hint only reads the command's stderr.
const NEEDS_PASSWORD_CMD = "echo 'sudo: a password is required' >&2; exit 1"
const SUDO_OPTION_HINT = "        sudo needs a password on this host, so set the sudo option on host()"

describe("renderHostBlock for a sudo that needed a password", () => {
  it("should hint at the sudo option under the failed step, on a host that doesn't declare sudo", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.read(NEEDS_PASSWORD_CMD)
    }, "apply")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      `      failed to read '${NEEDS_PASSWORD_CMD}' -> exited with code 1`,
      "        stderr: sudo: a password is required",
      SUDO_OPTION_HINT,
    ])
  })

  it("should not hint at a failure the script throws, even after a sudo failed", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.inspect(NEEDS_PASSWORD_CMD)
      throw new Error("the service didn't start")
    }, "apply")

    expect(hostBlock?.split("\n").slice(1)).toStrictEqual([
      "  ! failed: (host fn)",
      "      the service didn't start",
      "        thrown in the host function, outside any step",
    ])
  })

  it("should not hint when sudo failed in an earlier step than the one that failed", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.inspect(NEEDS_PASSWORD_CMD)
      await h.read("echo 'permission denied' >&2; exit 1")
    }, "apply")

    expect(hostBlock).not.toContain("sudo option")
  })

  it("should not hint for a failure with other stderr", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.read("echo 'permission denied' >&2; exit 1")
    }, "apply")

    expect(hostBlock).not.toContain("sudo option")
  })

  it("should not hint on a host that didn't fail", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.inspect(NEEDS_PASSWORD_CMD)
      },
      "apply",
    )

    expect(hostRecord.failure).toBeUndefined()
  })
})

describe("renderHostBlock and renderSummary for a warning", () => {
  it("should show a link to a missing path that's already right without --verbose, and count it", async () => {
    const { linkPath, target } = await createBrokenLink()
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.link(linkPath, target)
      },
      "plan",
    )

    expect([renderRecord(hostRecord, "plan"), renderRecordsSummary([hostRecord], "plan")]).toStrictEqual([
      ["a", `  = unchanged: (link) ${linkPath}`, `      warning: nothing exists at target -> ${target}`].join("\n"),
      "a   unchanged, 1 warning",
    ])
  })

  it("should warn about the state apply left", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const target = path.join(directory, "missing")
    const hostBlock = await formatBlock(async (h) => {
      await h.link(linkPath, target)
    }, "apply")

    expect(hostBlock?.split("\n").at(-1)).toBe(`      warning: nothing exists at target -> ${target}`)
  })

  it("should count every warning after the change count", async () => {
    const { directory, linkPath, target } = await createBrokenLink()
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.link(linkPath, target)
        await h.link(path.join(directory, "new-link"), target)
      },
      "plan",
    )

    expect(renderRecordsSummary([hostRecord], "plan").split("\n").at(-1)).toBe("a   1 change, 2 warnings")
  })

  // Skip this as root, because root can write to any directory, so the write wouldn't fail.
  it.skipIf(isRoot)("should show a failed step's warning after its error", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    await chmod(directory, 0o555)

    try {
      const target = path.join(directory, "missing")
      const hostBlock = await formatBlock(async (h) => {
        await h.link(linkPath, target)
      }, "apply")
      const lines = hostBlock?.split("\n") ?? []

      // Check the status line and the last line, because the error between them is the platform's `mktemp` message.
      expect(lines[1]).toBe(`  ! failed: (link) ${linkPath}`)
      expect(lines.at(-1)).toBe(`        warning: nothing exists at target -> ${target}`)
    } finally {
      await chmod(directory, 0o755)
    }
  })
})

/** Returns a host function that only calls `log`, so it makes no step. */
const logOnly =
  (log: (h: Host) => void): HostFunction =>
  async (h) => {
    log(h)
    // Await something, because a host function returns a promise, and the lint fix strips `async` without an `await`.
    await Promise.resolve()
  }

const logBetweenSteps = async (h: Host) => {
  await h.read("true")
  h.log.info("Debian 11, so the Incus setup is skipped")
  h.log.warn("the old unit is still there")
  await h.ensure("Install Caddy", { want: true, check: "false", fix: "true" })
}

describe("renderHostBlock and renderSummary for a log between steps", () => {
  it("should show a warning between the steps around it at the default level, and leave out an info", async () => {
    const hostRecord = await runNamedHost("a", logBetweenSteps, "plan")

    expect(renderRecord(hostRecord, "plan")).toBe(
      ["a", "  (log) warning: the old unit is still there", "  ~ change: (ensure) Install Caddy"].join("\n"),
    )
  })

  it("should show an info from level 1, in script order with the steps", async () => {
    const hostRecord = await runNamedHost("a", logBetweenSteps, "plan")

    expect(renderRecord(hostRecord, "plan", 1)).toBe(
      [
        "a",
        "  · observed: (read) true",
        "  (log) info: Debian 11, so the Incus setup is skipped",
        "  (log) warning: the old unit is still there",
        "  ~ change: (ensure) Install Caddy",
      ].join("\n"),
    )
  })

  it("should count a shown warning in the summary, and never an info", async () => {
    const hostRecord = await runNamedHost("a", logBetweenSteps, "plan")

    expect([
      renderRecordsSummary([hostRecord], "plan").split("\n").at(-1),
      renderRecordsSummary([hostRecord], "plan", 1).split("\n").at(-1),
    ]).toStrictEqual(["a   1 change, 1 warning", "a   1 change, 1 warning"])
  })

  it("should give a host that only logged an info no block by default, and a block from level 1", async () => {
    const hostRecord = await runNamedHost(
      "a",
      logOnly((h) => {
        h.log.info("nothing to do here")
      }),
      "plan",
    )

    expect([renderRecord(hostRecord, "plan"), renderRecord(hostRecord, "plan", 1)]).toStrictEqual([
      undefined,
      ["a", "  (log) info: nothing to do here"].join("\n"),
    ])
  })

  it("should give a host whose script only logged no empty script note", async () => {
    const hostBlock = await formatBlock(
      logOnly((h) => {
        h.log.warn("only this")
      }),
      "plan",
    )

    expect(hostBlock).toBe(["a", "  (log) warning: only this"].join("\n"))
  })

  it("should line up a multi-line log's later lines under its first line's text", async () => {
    const hostBlock = await formatBlock(
      logOnly((h) => {
        h.log.warn("the first line\nthe second line")
      }),
      "plan",
    )

    expect(hostBlock).toBe(["a", "  (log) warning: the first line", "                 the second line"].join("\n"))
  })
})

/** Returns a check that logs `info` every time, and `warning` only once the marker at `markerPath` exists. */
const checkAndLog =
  (h: Host, markerPath: string) =>
  async ({ inspect }: ReadTools): Promise<boolean> => {
    h.log.info("checked")
    const { exitCode } = await inspect(`test -e '${markerPath}'`)
    if (exitCode === 0) h.log.warn("found it")
    return exitCode === 0
  }

describe("renderHostBlock and renderSummary for a step's logs", () => {
  it("should show a step's warning under it at the default level, which brings up a step that was already right", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Check it", {
        want: true,
        check: async ({ read }) => {
          h.log.warn("looks off")
          return (await read("echo yes")) === "yes"
        },
        fix: "true",
      })
    }, "plan")

    expect(hostBlock).toBe(["a", "  = unchanged: (ensure) Check it", "      (log) warning: looks off"].join("\n"))
  })

  it("should show a step's info only from level 1", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.ensure("Check it", {
          want: true,
          check: async ({ read }) => {
            h.log.info("all good")
            return (await read("echo yes")) === "yes"
          },
          fix: "true",
        })
      },
      "plan",
    )

    expect([renderRecord(hostRecord, "plan"), renderRecord(hostRecord, "plan", 1)]).toStrictEqual([
      undefined,
      ["a", "  = unchanged: (ensure) Check it", "      (log) info: all good"].join("\n"),
    ])
  })

  it("should show a log the check logs before and after the fix once, and a new one after the fix too", async () => {
    const markerPath = path.join(await makeTempDir(), "made")
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.ensure("Make marker", { want: true, check: checkAndLog(h, markerPath), fix: `touch '${markerPath}'` })
      },
      "apply",
    )

    expect([renderRecord(hostRecord, "apply", 1), renderRecordsSummary([hostRecord], "apply")]).toStrictEqual([
      ["a", "  ~ change: (ensure) Make marker", "      (log) info: checked", "      (log) warning: found it"].join(
        "\n",
      ),
      "a   1 change, 1 warning",
    ])
  })

  it("should show a step's logs after how its value would change, in a column of their own", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Start it", {
        want: "active",
        check: async ({ read }) => {
          h.log.warn("it was stopped")
          return read("echo inactive")
        },
        fix: "true",
      })
    }, "plan")

    expect(hostBlock).toBe(
      [
        "a",
        "  ~ change: (ensure) Start it",
        "      got:  inactive",
        "      want: active",
        "      (log) warning: it was stopped",
      ].join("\n"),
    )
  })

  it("should show the logs a failed step logged under its error", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Make it", {
        want: true,
        check: async ({ read }) => {
          h.log.warn("about to fail")
          return (await read("echo no")) === "yes"
        },
        fix: "exit 1",
      })
    }, "apply")

    expect(hostBlock).toBe(
      [
        "a",
        "  ! failed: (ensure) Make it",
        "      failed to run the fix -> exited with code 1",
        "        (log) warning: about to fail",
      ].join("\n"),
    )
  })

  it("should line up a step's multi-line log's later lines under its first line's text", async () => {
    const hostBlock = await formatBlock(async (h) => {
      await h.ensure("Check it", {
        want: true,
        check: async ({ read }) => {
          h.log.warn("the first line\nthe second line")
          return (await read("echo yes")) === "yes"
        },
        fix: "true",
      })
    }, "plan")

    expect(hostBlock?.split("\n").slice(2)).toStrictEqual([
      "      (log) warning: the first line",
      "                     the second line",
    ])
  })

  it("should count a warning logged before and after the fix once in the summary", async () => {
    const markerPath = path.join(await makeTempDir(), "made")
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.ensure("Make marker", {
          want: true,
          check: async ({ inspect }) => {
            h.log.warn("same every time")
            return (await inspect(`test -e '${markerPath}'`)).exitCode === 0
          },
          fix: `touch '${markerPath}'`,
        })
        h.log.warn("between steps")
      },
      "apply",
    )

    expect(renderRecordsSummary([hostRecord], "apply")).toBe("a   1 change, 2 warnings")
  })
})

// Match what a command printed at -vvv, which starts past every tool and prompt.

/** Applies an `ensure` whose check logs with `checkAndLog`, and whose fix logs before it makes the marker. */
const applyMakeMarkerAndLog = async () => {
  const markerPath = path.join(await makeTempDir(), "made")
  const hostRecord = await runNamedHost(
    "a",
    async (h) => {
      await h.ensure("Make marker", {
        want: true,
        check: checkAndLog(h, markerPath),
        fix: async ({ exec }) => {
          h.log.info("making it")
          await exec(`touch '${markerPath}'`)
        },
      })
    },
    "apply",
  )
  return { markerPath, hostRecord }
}

describe("renderHostBlock and renderSummary for a step's logs among its commands", () => {
  it("should show every log in place among the commands, under its part's heading, with -vv, starting in the tool column", async () => {
    const { markerPath, hostRecord } = await applyMakeMarkerAndLog()

    expect(renderRecord(hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  ~ change: (ensure) Make marker",
      "      commands:",
      "        check:",
      "          (log)     info: checked",
      `          (inspect) $ test -e '${markerPath}'`,
      "        fix:",
      "          (log)     info: making it",
      `          (exec)    $ touch '${markerPath}'`,
      "        verify:",
      "          (log)     info: checked",
      `          (inspect) $ test -e '${markerPath}'`,
      "          (log)     warning: found it",
    ])
  })

  it("should count a warning once in the summary with -vv, where it shows among the commands", async () => {
    const { hostRecord } = await applyMakeMarkerAndLog()

    expect(renderRecordsSummary([hostRecord], "apply", 2)).toBe("a   1 change, 1 warning")
  })

  it("should show a run's logs among its commands", async () => {
    const hostSession = await createSession("apply")
    const { host: h } = hostSession
    await h.run("Restart", {
      after: "always",
      command: async ({ exec }) => {
        await exec("true")
        h.log.info("restarted")
      },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(2)).toStrictEqual([
      "      commands:",
      "        (exec) $ true",
      "        (log)  info: restarted",
    ])
  })

  it("should give a step that only logged a commands heading with -vv, with its logs under it", async () => {
    const hostSession = await createSession("apply")
    const { host: h } = hostSession
    await h.run("Say hi", {
      after: "always",
      command: async () => {
        h.log.warn("the first line\nthe second line")
        // Await something, because a run function returns a promise.
        // The lint fix strips `async` from a function without an `await`.
        await Promise.resolve()
      },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  > always: (run) Say hi",
      "      commands:",
      "        (log) warning: the first line",
      "                       the second line",
    ])
  })
})

/** Returns a command that counts its runs in a temp file, and prints `waiting` until run `readyRun`, then `ready`. */
const createReadyCommand = async (readyRun: number) => {
  const counter = path.join(await makeTempDir(), "count")
  return `n=$(( $(cat '${counter}' 2>/dev/null || echo 0) + 1 )); echo "$n" > '${counter}'; [ "$n" -ge ${readyRun} ] && echo ready || echo waiting`
}

/**
 * Applies an `ensure` whose check logs, then runs a command that prints `waiting` twice after the fix, then `ready`, so
 * its 2nd check after the fix matches the 1st. Pins the verify phase's time at 58 seconds.
 */
const applyRepeatedChecks = async () => {
  const command = await createReadyCommand(4)
  const hostRecord = await runNamedHost(
    "a",
    async (h) => {
      await h.ensure("Start", {
        want: "ready",
        check: async ({ read }) => {
          h.log.info("checking")
          h.log.warn("still starting")
          return read(command)
        },
        fix: "true",
        verify: { timeout: 5000, interval: 10 },
      })
    },
    "apply",
  )
  // Pin the verify phase's time, so the note doesn't depend on how fast the checks ran.
  const [stepRecord] = getStepRecords(hostRecord)
  if (stepRecord?.isConvergeStep) stepRecord.verifyDuration = toMilliseconds(58_000)

  return { command, hostRecord }
}

/** The timeout of the wait in `applyTimedOutEnsure`, which its last verify attempt sleeps past. */
const TIMED_OUT_WAIT_MS = 1000

/**
 * Applies an `ensure` whose check never matches, so it fails when its wait's time is up. Ends the wait at its 4th
 * verify attempt, however fast the host runs commands, and pins the verify phase's time at 6 seconds.
 */
const applyTimedOutEnsure = async () => {
  let checkCount = 0
  const hostRecord = await runNamedHost(
    "a",
    async (h) => {
      await h.ensure("Start", {
        want: "ready",
        check: async ({ read }) => {
          checkCount += 1
          // Sleep past the deadline on the 5th check, because the 1st is the check before the fix.
          if (checkCount === 5) await sleep(TIMED_OUT_WAIT_MS)
          return read("echo waiting")
        },
        fix: "true",
        verify: { timeout: TIMED_OUT_WAIT_MS, interval: 10 },
      })
    },
    "apply",
  )
  // Pin the verify phase's time, so the note doesn't depend on how fast the checks ran.
  const [stepRecord] = getStepRecords(hostRecord)
  if (stepRecord?.isConvergeStep) stepRecord.verifyDuration = toMilliseconds(6000)

  return hostRecord
}

/** Applies an `ensure` whose counting check matches on its 4th run, so it checks 3 times after the fix. */
const applyWaitedEnsure = async () => {
  const check = await createCountingCheck()
  const hostRecord = await runNamedHost(
    "a",
    async (h) => {
      await h.ensure("Start", { want: "4", check, fix: "true", verify: { timeout: 5000, interval: 10 } })
    },
    "apply",
  )
  return { check, hostRecord }
}

describe("renderHostBlock for a step that waited for its fix to take effect", () => {
  it("should number each verify attempt under verify with -vv, each whole when its output changed", async () => {
    const { check, hostRecord } = await applyWaitedEnsure()

    const lines = renderRecord(hostRecord, "apply", 2)?.split("\n") ?? []
    const commandsLines = lines.slice(lines.indexOf("      commands:"))

    expect(commandsLines).toStrictEqual([
      "      commands:",
      "        check:",
      `          $ ${check}`,
      "        fix:",
      "          $ true",
      "        verify:",
      "          attempt 1:",
      `            $ ${check}`,
      "          attempt 2:",
      `            $ ${check}`,
      "          attempt 3:",
      `            $ ${check}`,
    ])
  })

  it("should show a verify attempt that matched the one before it as one line at the attempts' level with -vv", async () => {
    const { command, hostRecord } = await applyRepeatedChecks()

    expect(renderRecord(hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  ~ change: (ensure) Start",
      "      options: verify { timeout, interval }",
      "      got:  waiting",
      "      want: ready",
      "      3 verify attempts over 58s",
      "      commands:",
      "        check:",
      "          (log)  info: checking",
      "          (log)  warning: still starting",
      `          (read) $ ${command}`,
      "        fix:",
      "                 $ true",
      "        verify:",
      "          attempt 1:",
      "            (log)  info: checking",
      "            (log)  warning: still starting",
      `            (read) $ ${command}`,
      "          same as the verify attempt before, 1 more time",
      "          attempt 3:",
      "            (log)  info: checking",
      "            (log)  warning: still starting",
      `            (read) $ ${command}`,
    ])
  })

  it("should show a repeated verify attempt's logs once under the step with -v, and count its warning once", async () => {
    const { hostRecord } = await applyRepeatedChecks()

    expect(renderRecord(hostRecord, "apply", 1)?.split("\n")).toStrictEqual([
      "a",
      "  ~ change: (ensure) Start",
      "      got:  waiting",
      "      want: ready",
      "      3 verify attempts over 58s",
      "      (log) info: checking",
      "      (log) warning: still starting",
    ])
    expect(renderRecordsSummary([hostRecord], "apply", 1)).toBe("a   1 change, 1 warning")
  })

  it("should show how many verify attempts a failed step made at every level", async () => {
    const hostRecord = await applyTimedOutEnsure()

    expect(renderRecord(hostRecord, "apply")?.split("\n")).toStrictEqual([
      "a",
      "  ! failed: (ensure) Start",
      "      verification failed after the 1s timeout",
      "        got:  waiting",
      "        want: ready",
      "        4 verify attempts over 6s",
    ])
  })

  it("should end with the last verify attempt when every attempt matched the one before it", async () => {
    const hostRecord = await applyTimedOutEnsure()

    const lines = renderRecord(hostRecord, "apply", 2)?.split("\n") ?? []
    const commandsLines = lines.slice(lines.indexOf("        commands:"))

    expect(commandsLines).toStrictEqual([
      "        commands:",
      "          check:",
      "            (read) $ echo waiting",
      "          fix:",
      "                   $ true",
      "          verify:",
      "            attempt 1:",
      "              (read) $ echo waiting",
      "            same as the verify attempt before, 2 more times",
      "            attempt 4:",
      "              (read) $ echo waiting",
    ])
  })
})

describe("renderHostBlock for a step still open from an earlier apply", () => {
  it.each(["apply", "plan"] as const)(
    "should show it as resume, and the run it triggers, at level 0 in %s",
    async (mode) => {
      expect(renderRecord(await resumeAfterFailedApply(mode), mode)).toBe(
        [
          "a",
          "  an earlier apply didn't finish, so follow-ups that didn't complete still trigger",
          "  ^ resume: (ensure) Make marker",
          "  > triggered: (run) Restart   triggered because it didn't complete in an earlier unfinished apply",
        ].join("\n"),
      )
    },
  )

  it.each(["apply", "plan"] as const)(
    "should note the unfinished apply once, for every step still open, in %s",
    async (mode) => {
      const firstMarker = await createMarker()
      const secondMarker = await createMarker()
      const hostRecord = await runAfterApply(async (h, isFirstApply) => {
        await h.ensure("Make first marker", firstMarker)
        await h.ensure("Make second marker", secondMarker)
        if (isFirstApply) throwBoom()
      }, mode)

      expect(renderRecord(hostRecord, mode)).toBe(
        [
          "a",
          "  an earlier apply didn't finish, so follow-ups that didn't complete still trigger",
          "  ^ resume: (ensure) Make first marker",
          "  ^ resume: (ensure) Make second marker",
        ].join("\n"),
      )
    },
  )

  it("should leave the status reason off a run it triggers that fails, which shows its error", async () => {
    expect(renderRecord(await resumeAfterFailedApply("apply", "exit 1"), "apply")).toBe(
      [
        "a",
        "  an earlier apply didn't finish, so follow-ups that didn't complete still trigger",
        "  ^ resume: (ensure) Make marker",
        "  ! failed: (run) Restart",
        "      exited with code 1",
      ].join("\n"),
    )
  })

  it("should leave it out of the summary's count, which counts only the run", async () => {
    expect(renderRecordsSummary([await resumeAfterFailedApply("apply")], "apply")).toBe("a   1 change")
  })
})

describe("renderHostBlock and renderSummary for a prompt", () => {
  it("should show 'will prompt:' for a manual with no fix and 'may prompt:' for one with a fix in plan", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.manual("Grant access", {
          want: true,
          check: "false",
          prompt: "Open Privacy & Security,\nand turn on Terminal.",
        })
        await h.manual("Set handlers", { want: true, check: "false", fix: "true", prompt: "Approve the prompts." })
      },
      "plan",
    )

    expect([renderRecord(hostRecord, "plan"), renderRecordsSummary([hostRecord], "plan")]).toStrictEqual([
      [
        "a",
        "  ~ change: (manual) Grant access",
        "      will prompt: Open Privacy & Security,",
        "                   and turn on Terminal.",
        "  ~ change: (manual) Set handlers",
        "      may prompt: Approve the prompts.",
      ].join("\n"),
      [
        "Steps after a change were checked without that change, so apply may differ.",
        "",
        "a   2 changes (1 will prompt, 1 may prompt)",
      ].join("\n"),
    ])
  })

  it("should show a ranAlways run that would prompt in plan at the default level, and count its prompt", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.run("Log out", { after: "always", prompt: "Log out and back in." })
      },
      "plan",
    )

    expect([renderRecord(hostRecord, "plan"), renderRecordsSummary([hostRecord], "plan")]).toStrictEqual([
      ["a", "  > always: (run) Log out", "      will prompt: Log out and back in."].join("\n"),
      "a   1 change (1 will prompt)",
    ])
  })

  it("should show 'prompted:' in apply for a step that prompted, and nothing for one whose fix was enough", async () => {
    const dir = await makeTempDir()
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        for (const stepName of ["Set handlers", "Grant access"]) {
          const marker = path.join(dir, stepName)
          // oxlint-disable-next-line no-await-in-loop - steps run one at a time
          await h.manual(stepName, {
            want: true,
            check: `test -f '${marker}'`,
            fix: `touch '${marker}'`,
            prompt: "Turn on Full Disk Access.",
          })
        }
      },
      "apply",
    )
    // Record the prompt the way `promptUntil` does, because an in-process test can't prompt.
    const [, promptedRecord] = getFinishedStepRecords(hostRecord)
    if (promptedRecord) promptedRecord.prompt = { text: "Turn on Full Disk Access.", when: "prompted" }

    expect([renderRecord(hostRecord, "apply"), renderRecordsSummary([hostRecord], "apply")]).toStrictEqual([
      [
        "a",
        "  ~ change: (manual) Set handlers",
        "  ~ change: (manual) Grant access",
        "      prompted: Turn on Full Disk Access.",
      ].join("\n"),
      "a   2 changes (1 prompted)",
    ])
  })

  it("should show 1 verify attempt in the singular with -v, for a verify phase that waited", async () => {
    const marker = path.join(await makeTempDir(), "marker")
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.manual("Grant access", {
          want: true,
          check: `test -f '${marker}'`,
          fix: `touch '${marker}'`,
          prompt: "Turn on Full Disk Access.",
        })
      },
      "apply",
    )
    // Record the time the way `converge` does once a wait ran, because an in-process test can't prompt.
    const [stepRecord] = getStepRecords(hostRecord)
    if (stepRecord?.isConvergeStep) stepRecord.verifyDuration = toMilliseconds(40_000)

    expect(renderRecord(hostRecord, "apply", 1)?.split("\n")).toStrictEqual([
      "a",
      "  ~ change: (manual) Grant access",
      "      1 verify attempt over 40s",
    ])
  })

  it("should show the check's values without saying they're from before a fix, for a failed step with no fix", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.manual("Grant access", { want: true, check: "false", prompt: "Turn on Full Disk Access." })
      },
      "apply",
    )

    expect(renderRecord(hostRecord, "apply", 1)?.split("\n")).toStrictEqual([
      "a",
      "  ! failed: (manual) Grant access",
      "      can't prompt, because stdin or stderr isn't a terminal",
      "        got:  exit code 1",
      "        want: exit code 0",
    ])
  })

  it("should show only the error under the failure of a step that couldn't prompt", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.manual("Grant access", { want: true, check: "false", prompt: "Turn on Full Disk Access." })
      },
      "apply",
    )

    expect([renderRecord(hostRecord, "apply"), renderRecordsSummary([hostRecord], "apply")]).toStrictEqual([
      ["a", "  ! failed: (manual) Grant access", "      can't prompt, because stdin or stderr isn't a terminal"].join(
        "\n",
      ),
      "a   failed",
    ])
  })
})

describe("renderStepKindAndName", () => {
  it("should show a step's kind and only the first line of its name", async () => {
    const hostRecord = await runNamedHost(
      "a",
      async (h) => {
        await h.read("echo a\necho b")
      },
      "plan",
    )

    expect(getFinishedStepRecords(hostRecord).map((stepRecord) => renderStepKindAndName(stepRecord))).toStrictEqual([
      "(read) echo a",
    ])
  })
})

describe("renderSummary", () => {
  it("should list each host's status, padded to the longest name, after the plan reminder", async () => {
    const hostRecords = [
      await runNamedHost("caddy", stayRight, "plan"),
      await runNamedHost("immich", failRead, "plan"),
      await runNamedHost("sonarr", changeAndRun, "plan"),
      await runNamedHost("web", changeOnce, "plan"),
    ]

    expect(renderRecordsSummary(hostRecords, "plan")).toBe(
      [
        "Steps after a change were checked without that change, so apply may differ.",
        "",
        "caddy    unchanged",
        "immich   failed",
        "sonarr   2 changes",
        "web      1 change",
      ].join("\n"),
    )
  })

  it("should count waiting steps apart from changes", async () => {
    const hostRecords = [await runNamedHost("macbook", waitOnBrew, "plan")]

    expect(renderRecordsSummary(hostRecords, "plan").split("\n").at(-1)).toBe("macbook   1 change, 1 waiting")
  })

  it("should leave out the reminder, and count nothing, when only an always run would run", async () => {
    const hostRecords = [await runNamedHost("a", runOnce, "plan")]

    expect(renderRecordsSummary(hostRecords, "plan")).toBe("a   unchanged")
  })

  it("should count an always run in plan with -v, where its line shows", async () => {
    const hostRecords = [await runNamedHost("a", runOnce, "plan")]

    expect(renderRecordsSummary(hostRecords, "plan", 1)).toBe("a   1 change")
  })

  it("should show the reminder when only an open change triggered a run", async () => {
    expect(renderRecordsSummary([await resumeAfterFailedApply("plan")], "plan")).toBe(
      ["Steps after a change were checked without that change, so apply may differ.", "", "a   1 change"].join("\n"),
    )
  })

  it("should leave out the reminder in apply", async () => {
    const hostRecords = [await runNamedHost("a", runOnce, "apply")]

    expect(renderRecordsSummary(hostRecords, "apply")).toBe("a   1 change")
  })
})

describe("hasDrift", () => {
  it("should be true when a step's check did not pass", async () => {
    expect(hasDrift(await planBlock(changeOnce))).toBe(true)
  })

  it("should be false when only a run happened", async () => {
    expect(hasDrift(await planBlock(runOnce))).toBe(false)
  })

  it("should be false when the only step failed", async () => {
    expect(hasDrift(await planBlock(failRead))).toBe(false)
  })

  it("should be true when only an open change triggered a run", async () => {
    const hostBlock = toHostBlock(await resumeAfterFailedApply("plan"), "plan")

    expect(hasDrift(hostBlock)).toBe(true)
  })

  it("should be false for a resume step whose run already completed", async () => {
    const hostBlock = toHostBlock(await resumeAfterRunCompleted("plan"), "plan")

    expect(hasDrift(hostBlock)).toBe(false)
  })
})

/**
 * Returns a temp directory with `old.conf` holding `a`, and the path of `new.conf`, which doesn't exist yet. The names
 * are the same length, so the paths line up.
 */
const createSudoPaths = async () => {
  const directory = await makeTempDir()
  const oldPath = path.join(directory, "old.conf")
  await bun.write(oldPath, "a\n")
  return { directory, oldPath, newPath: path.join(directory, "new.conf") }
}

describe("renderHostBlock for what a command printed", () => {
  it("should show each command's exit code under it with -vvv", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it", {
      after: "always",
      command: async ({ exec, inspect }) => {
        await exec("true")
        await inspect("exit 3")
      },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n")).toStrictEqual([
      "a",
      "  > always: (run) Check it",
      "      commands:",
      "        (exec)    $ true",
      "                      output:",
      "                        exit: 0",
      "        (inspect) $ exit 3",
      "                      output:",
      "                        exit: 3",
    ])
  })

  it("should show stdout and stderr after the exit code, lined up, with later lines under the first", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Print it", {
      after: "always",
      command: String.raw`printf '  one\ntwo  \n\n'; echo oops >&2`,
    })

    // Skip the run's own output, which shows before its commands.
    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(6)).toStrictEqual([
      "            output:",
      "              exit:   0",
      "              stdout:   one",
      "                      two",
      "              stderr: oops",
    ])
  })

  it("should leave out terminal escape codes, and a stream that holds nothing else", async () => {
    const hostSession = await createSession()
    await hostSession.host.read(String.raw`printf '\033[31mred\033[0m\n'; printf '\033[?25l' >&2`)

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(-2)).toStrictEqual([
      "        exit:   0",
      "        stdout: red",
    ])
  })

  it("should show every line of a long stdout", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("seq 25")

    const lines = renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n")

    expect([lines?.length, lines?.at(-1)]).toStrictEqual([29, "                25"])
  })

  it("should show a secret in a command's output as [MASKED]", async () => {
    const hostSession = await createSession()
    await hostSession.host.read('printf %s "$TOKEN"', { secretEnv: { TOKEN: "s3cret-value" } })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(-3)).toStrictEqual([
      "      output:",
      "        exit:   0",
      "        stdout: [MASKED]",
    ])
  })

  it("should show only the phases that ran", async () => {
    const hostSession = await createSession("apply")
    await attempt(async () => hostSession.host.ensure("Set it", { want: true, check: "false", fix: "exit 1" }))

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(-5)).toStrictEqual([
      "        commands:",
      "          check:",
      "            $ false",
      "          fix:",
      "            $ exit 1",
    ])
  })

  it("should head a step that was already right with its one check's phase with -vv", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.ensure("Check it", { want: true, check: "true", fix: "true" })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(2)).toStrictEqual([
      "      commands:",
      "        check:",
      "          $ true",
    ])
  })

  it("should start a multi-line command's later lines with a continuation prompt, inside a phase", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.ensure("Check it", { want: true, check: "echo hi\ntrue", fix: "true" })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(2, 7)).toStrictEqual([
      "      commands:",
      "        check:",
      "          $ echo hi",
      "          > true",
      "              output:",
    ])
  })

  it("should leave the exit codes out with -vv", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it", { after: "always", command: "true" })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(2)).toStrictEqual([
      "      commands:",
      "        $ true",
    ])
  })

  it("should show a read's exit code right under its line, after its options", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("true")
    await hostSession.host.read("true", { env: { A: "1" } })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n")).toStrictEqual([
      "a",
      "  · observed: (read) true",
      "      output:",
      "        exit: 0",
      "  · observed: (read) true",
      "      options:",
      "        env:",
      "          A: 1",
      "      output:",
      "        exit: 0",
    ])
  })

  it("should show ssh's stderr after the error of a command ssh couldn't run", () => {
    const error = err(
      "failed to run the command over ssh",
      new CommandExitError({ stdout: "", stderr: "Connection refused\r\n", exitCode: 255 }, "ssh connection"),
    )
    const hostRecord: HostRecord = {
      ...createHostRecord("a", "a.lan"),
      preparationCommands: [
        { kind: "command", cmd: "true", label: "home directory", toolCall: undefined, output: error },
      ],
      failure: { kind: "preparation", error, hints: [] },
    }

    expect(renderRecord(hostRecord, "plan", 3)?.split("\n").slice(2)).toStrictEqual([
      "      failed to run the command over ssh -> exited with code 255",
      "        stderr: Connection refused",
      "        commands:",
      "          $ <home directory>",
      "              output:",
      "                error:  failed to run the command over ssh -> exited with code 255",
      "                stderr: Connection refused",
    ])
  })

  it("should show a command's error in place of its exit code when it couldn't run", async () => {
    // Stand in for a transport that can't reach the host, so no command runs at all.
    // oxlint-disable-next-line typescript/require-await - a transport returns a promise, and this one fails without awaiting
    const hostSession = await createWrappedSession("apply", () => async () => err("the connection dropped", undefined))
    await attempt(async () => hostSession.host.run("Check it", { after: "always", command: "true" }))

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(3)).toStrictEqual([
      "        commands:",
      "          $ true",
      "              output:",
      "                error: the connection dropped",
    ])
  })
})

describe("renderHostBlock for a step's commands", () => {
  it("should list a step's commands under a commands heading with -vv, a heading for each part, after its other details", async () => {
    const filePath = path.join(await makeTempDir(), "hostname")
    const hostSession = await createSession("apply")
    await hostSession.host.ensure("Set the hostname", {
      want: "web1",
      check: `cat '${filePath}' 2>/dev/null || true`,
      fix: `printf web1 > '${filePath}'`,
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  ~ change: (ensure) Set the hostname",
      "      got:  ''",
      "      want: web1",
      "      commands:",
      "        check:",
      `          $ cat '${filePath}' 2>/dev/null || true`,
      "        fix:",
      `          $ printf web1 > '${filePath}'`,
      "        verify:",
      `          $ cat '${filePath}' 2>/dev/null || true`,
    ])
  })

  it("should leave the commands out with -v", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it", { after: "always", command: "true" })

    expect(renderRecord(hostSession.hostRecord, "apply", 1)?.split("\n")).toStrictEqual([
      "a",
      "  > always: (run) Check it",
    ])
  })

  it("should list no commands for a read, because its name is its command", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("true")

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  · observed: (read) true",
    ])
  })

  it("should show a command tsinfra wrote by its label, in angle brackets", async () => {
    const newPath = path.join(await makeTempDir(), "new.conf")
    const hostSession = await createSession("plan")
    await hostSession.host.file(newPath, "a\n")

    expect(renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n").slice(2)).toStrictEqual([
      "      content: new file, 2 bytes",
      "      commands:",
      "        check:",
      "          $ <file details script>",
    ])
  })

  it("should start a multi-line command's later lines with a continuation prompt", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it twice", { after: "always", command: "true\ntrue" })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(2)).toStrictEqual([
      "      commands:",
      "        $ true",
      "        > true",
    ])
  })

  it("should list a failed step's commands under its error, after what it found and before its hint", async () => {
    const hostSession = await createSession("apply")
    await attempt(async () =>
      hostSession.host.ensure("Set it", { want: true, check: "false", fix: NEEDS_PASSWORD_CMD }),
    )

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(3)).toStrictEqual([
      "        stderr: sudo: a password is required",
      "        values before the fix",
      "        got:    exit code 1",
      "        want:   exit code 0",
      "        commands:",
      "          check:",
      "            $ false",
      "          fix:",
      `            $ ${NEEDS_PASSWORD_CMD}`,
      SUDO_OPTION_HINT,
    ])
  })

  it("should show a secret in a command's text as [MASKED]", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check the token", {
      after: "always",
      command: 'test "$TOKEN" = s3cret-value',
      secretEnv: { TOKEN: "s3cret-value" },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(-2)).toStrictEqual([
      "      commands:",
      '        $ test "$TOKEN" = [MASKED]',
    ])
  })
})

const setHostnameWithExec = async () => {
  const filePath = path.join(await makeTempDir(), "hostname")
  const hostSession = await createSession("apply")
  await hostSession.host.ensure("Set the hostname", {
    want: "web1",
    check: `cat '${filePath}' 2>/dev/null || true`,
    fix: async ({ exec }) => {
      await exec(`printf web1 > '${filePath}'`)
    },
  })
  return { filePath, hostRecord: hostSession.hostRecord }
}

describe("renderHostBlock for a tool call's tool", () => {
  it("should start a tool call's command with its tool, padded so the prompts line up", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it", {
      after: "always",
      command: async ({ exec, inspect }) => {
        await exec("true")
        await inspect("true")
      },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  > always: (run) Check it",
      "      commands:",
      "        (exec)    $ true",
      "        (inspect) $ true",
    ])
  })

  it("should line up a command with no tool past the column", async () => {
    const { filePath, hostRecord } = await setHostnameWithExec()

    expect(renderRecord(hostRecord, "apply", 2)?.split("\n").slice(4)).toStrictEqual([
      "      commands:",
      "        check:",
      `                 $ cat '${filePath}' 2>/dev/null || true`,
      "        fix:",
      `          (exec) $ printf web1 > '${filePath}'`,
      "        verify:",
      `                 $ cat '${filePath}' 2>/dev/null || true`,
    ])
  })

  it("should line up each command's output under its text, past the tool column, with -vvv", async () => {
    const { filePath, hostRecord } = await setHostnameWithExec()

    expect(renderRecord(hostRecord, "apply", 3)?.split("\n").slice(4)).toStrictEqual([
      "      commands:",
      "        check:",
      `                 $ cat '${filePath}' 2>/dev/null || true`,
      "                     output:",
      "                       exit: 0",
      "        fix:",
      `          (exec) $ printf web1 > '${filePath}'`,
      "                     output:",
      "                       exit: 0",
      "        verify:",
      `                 $ cat '${filePath}' 2>/dev/null || true`,
      "                     output:",
      "                       exit:   0",
      "                       stdout: web1",
    ])
  })

  it("should start a tool call's later command lines with a continuation prompt past its tool", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Say hi", {
      after: "always",
      command: async ({ exec }) => {
        await exec("echo hi\ntrue")
      },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(2)).toStrictEqual([
      "      commands:",
      "        (exec) $ echo hi",
      "               > true",
      "                   output:",
      "                     exit:   0",
      "                     stdout: hi",
    ])
  })
})

const runCatWithInput = async () => {
  const hostSession = await createSession("apply")
  await hostSession.host.run("Check it", {
    after: "always",
    command: async ({ exec }) => {
      await exec("cat >/dev/null", { input: "x", maskOutput: true })
    },
  })
  return hostSession.hostRecord
}

describe("renderHostBlock for a tool call's options", () => {
  it("should name a tool call's options under its command with -vv", async () => {
    const hostRecord = await runCatWithInput()

    expect(renderRecord(hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  > always: (run) Check it",
      "      commands:",
      "        (exec) $ cat >/dev/null",
      "                   options: input, maskOutput",
    ])
  })

  it("should show a tool call's options as a block before its output with -vvv", async () => {
    const hostRecord = await runCatWithInput()

    expect(renderRecord(hostRecord, "apply", 3)?.split("\n").slice(2)).toStrictEqual([
      "      commands:",
      "        (exec) $ cat >/dev/null",
      "                   options:",
      "                     input:      <content>",
      "                     maskOutput: true",
      "                   output:",
      "                     exit: 0",
    ])
  })

  it("should show a tool call's options inside its phase, at its output's indent", async () => {
    const filePath = path.join(await makeTempDir(), "hostname")
    const hostSession = await createSession("apply")
    await hostSession.host.ensure("Set the hostname", {
      want: "web1",
      check: `cat '${filePath}' 2>/dev/null || true`,
      fix: async ({ exec }) => {
        await exec(`cat > '${filePath}'`, { input: "web1" })
      },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(9, 15)).toStrictEqual([
      "        fix:",
      `          (exec) $ cat > '${filePath}'`,
      "                     options:",
      "                       input: <content>",
      "                     output:",
      "                       exit: 0",
    ])
  })

  it("should name a tool call's variables with -vv, and show their values, each secret masked, with -vvv", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it", {
      after: "always",
      command: async ({ exec }) => {
        await exec('test -n "$URL$TOKEN"', { env: { URL: "u" }, secretEnv: { TOKEN: "t0ken" } })
      },
    })

    expect(
      ([2, 3] as const).map((verbosity) =>
        renderRecord(hostSession.hostRecord, "apply", verbosity)?.split("\n").slice(3),
      ),
    ).toStrictEqual([
      ['        (exec) $ test -n "$URL$TOKEN"', "                   options: env { URL }, secretEnv { TOKEN }"],
      [
        '        (exec) $ test -n "$URL$TOKEN"',
        "                   options:",
        "                     env:",
        "                       URL: u",
        "                     secretEnv:",
        "                       TOKEN: [MASKED]",
        "                   output:",
        "                     exit: 0",
      ],
    ])
  })

  it("should show a tool call's path under its command", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it", {
      after: "always",
      command: async ({ exec }) => {
        await exec("true", { path: ["/opt/go/bin"] })
      },
    })

    expect(
      ([2, 3] as const).map((verbosity) =>
        renderRecord(hostSession.hostRecord, "apply", verbosity)?.split("\n").slice(3),
      ),
    ).toStrictEqual([
      ["        (exec) $ true", "                   options: path"],
      [
        "        (exec) $ true",
        "                   options:",
        "                     path: /opt/go/bin",
        "                   output:",
        "                     exit: 0",
      ],
    ])
  })

  it("should show no options for a tool call given only defaults", async () => {
    const hostSession = await createSession("apply")
    await hostSession.host.run("Check it", {
      after: "always",
      command: async ({ exec }) => {
        await exec("true", { path: [], maskOutput: false })
      },
    })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n").slice(2)).toStrictEqual([
      "      commands:",
      "        (exec) $ true",
    ])
  })
})

/** Plans a host that can't be prepared, and returns the lines its block shows before its failure. */
const renderUnpreparedOptions = async (sudo: HostSudo, verbosity: Verbosity) => {
  const loadedHost = loadHostDefinition(host({ name: "a", target: UNREACHABLE_TARGET, sudo }, throwBoom))
  const lines = renderRecord(await prepareAndRunHost(loadedHost, "plan"), "plan", verbosity)?.split("\n") ?? []
  return lines.slice(1, lines.indexOf(`  ! failed: (preparation) ${UNREACHABLE_TARGET}`))
}

describe("renderHostBlock for a host's options", () => {
  it("should name the host's options under its name with -vv, before its steps, and show their values with -vvv", async () => {
    const hostSession = await createSession("plan", {
      env: { EDITOR: "vim" },
      secretEnv: { TOKEN: "s3cret" },
      path: ["~/.bun/bin", "/opt/go/bin"],
    })
    await hostSession.host.read("true")

    expect(renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n")).toStrictEqual([
      "a",
      "  options: env { EDITOR }, secretEnv { TOKEN }, path",
      "  · observed: (read) true",
    ])
    expect(renderRecord(hostSession.hostRecord, "plan", 3)?.split("\n")).toStrictEqual([
      "a",
      "  options:",
      "    env:",
      "      EDITOR: vim",
      "    secretEnv:",
      "      TOKEN: [MASKED]",
      "    path: ~/.bun/bin",
      "          /opt/go/bin",
      "  · observed: (read) true",
      "      output:",
      "        exit: 0",
    ])
  })

  it("should leave the options out below -vv, where they don't give a host a block", async () => {
    const hostSession = await createSession("plan", { env: { EDITOR: "vim" } })
    await hostSession.host.read("true")

    expect([
      renderRecord(hostSession.hostRecord, "plan"),
      renderRecord(hostSession.hostRecord, "plan", 1),
    ]).toStrictEqual([undefined, "a\n  · observed: (read) true"])
  })

  it("should show them on a host that couldn't be prepared, with whether sudo was given a password", async () => {
    expect([
      await renderUnpreparedOptions(true, 2),
      await renderUnpreparedOptions(true, 3),
      await renderUnpreparedOptions({ password: "hunter2" }, 2),
      await renderUnpreparedOptions({ password: "hunter2" }, 3),
    ]).toStrictEqual([
      ["  options: sudo"],
      ["  options:", "    sudo: true"],
      ["  options: sudo { password }"],
      ["  options:", "    sudo:", "      password: [MASKED]"],
    ])
  })

  it("should keep every value in the full block when a level leaves them out of the shown one", async () => {
    const { hostRecord } = await createSession("plan", { env: { EDITOR: "vim" }, path: ["/opt/go/bin"] })
    const hostBlock = toHostBlock(hostRecord, "plan")

    toShownHostBlock(hostBlock, 2)

    expect(hostBlock).toStrictEqual(toHostBlock(hostRecord, "plan"))
  })

  it("should show them before the host's warnings and its note", async () => {
    const { hostRecord } = await createSession("plan", { path: ["/opt/go/bin"] })
    hostRecord.warnings.push({ kind: "unknownFact", fact: "platform", value: "FreeBSD" })

    expect(renderRecord(hostRecord, "plan", 2)?.split("\n")).toStrictEqual([
      "a",
      "  options: path",
      "  warning: unknown platform -> FreeBSD (h.facts.platform)",
      "    please report it at https://github.com/adamhl8/tsinfra/issues, so tsinfra can name it",
      "  empty script",
    ])
  })
})

describe("renderHostBlock for a step's options", () => {
  it("should show sudo on an options line under the step with -vv", async () => {
    const { oldPath, newPath } = await createSudoPaths()
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.file(oldPath, "a\n", { sudo: true })
    await hostSession.host.file(newPath, "a\n", { sudo: true })
    await hostSession.host.ensure("Install git", { want: true, check: "true", fix: "true" })

    expect(renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n")).toStrictEqual([
      "a",
      `  = unchanged: (file) ${oldPath}`,
      "      options: sudo",
      "      commands:",
      "        check:",
      "          $ <file details script>",
      `  ~ change: (file) ${newPath}`,
      "      options: sudo",
      "      content: new file, 2 bytes",
      "      commands:",
      "        check:",
      "          $ <file details script>",
      "  = unchanged: (ensure) Install git",
      "      commands:",
      "        check:",
      "          $ true",
    ])
  })

  it("should leave the options out below -vv", async () => {
    const { newPath } = await createSudoPaths()
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.file(newPath, "a\n", { sudo: true })

    expect(renderRecord(hostSession.hostRecord, "plan", 1)?.split("\n")).toStrictEqual([
      "a",
      `  ~ change: (file) ${newPath}`,
      "      content: new file, 2 bytes",
    ])
  })

  it("should show a waiting step's options under it", async () => {
    const { newPath } = await createSudoPaths()
    const { hostSession } = await createFakeSudoSession("plan")
    const brew = await hostSession.host.ensure("Install brew packages", { want: true, check: "false", fix: "true" })
    await hostSession.host.file(newPath, "a\n", { needs: [brew], sudo: true })
    await hostSession.host.ensure("Install fish", { needs: [brew], want: true, check: "true", fix: "true" })

    expect(renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n")).toStrictEqual([
      "a",
      "  ~ change: (ensure) Install brew packages",
      "      commands:",
      "        check:",
      "          $ false",
      `  ? waiting: (file) ${newPath}   needs 'Install brew packages'`,
      "      options: sudo",
      "  ? waiting: (ensure) Install fish   needs 'Install brew packages'",
    ])
  })

  // Skip this as root, because root can write to any directory, so the write wouldn't fail.
  it.skipIf(isRoot)("should show a failed step's options after its error and the failed command's output", async () => {
    const { directory, newPath } = await createSudoPaths()
    await chmod(directory, 0o500)
    const { hostSession } = await createFakeSudoSession("apply")

    try {
      await attempt(async () => hostSession.host.file(newPath, "a\n", { sudo: true }))
      const lines = renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n")

      expect([lines?.[1], lines?.[4]]).toStrictEqual([`  ! failed: (file) ${newPath}`, "        options: sudo"])
      expect(lines?.[3]).toStartWith("        stderr:  ")
    } finally {
      await chmod(directory, 0o755)
    }
  })

  it("should name the variables in env and secretEnv without their values", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("true", { env: { URL: "u", PORT: "1" }, secretEnv: { TOKEN: "t" } })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  · observed: (read) true",
      "      options: env { URL, PORT }, secretEnv { TOKEN }",
    ])
  })

  it("should name path with -vv, and show each entry on its own line as the script wrote it with -vvv", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("true", { env: { URL: "u" }, path: ["/opt/go/bin", "~/.bun/bin"] })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  · observed: (read) true",
      "      options: env { URL }, path",
    ])
    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(2)).toStrictEqual([
      "      options:",
      "        env:",
      "          URL: u",
      "        path: /opt/go/bin",
      "              ~/.bun/bin",
      "      output:",
      "        exit: 0",
    ])
  })

  it("should show a wait's timeout and interval as entries of verify, each as a duration", async () => {
    const hostSession = await createSession("plan")
    await hostSession.host.ensure("Start", { want: true, check: "true", fix: "true", verify: { timeout: 30_000 } })

    expect(renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n")).toStrictEqual([
      "a",
      "  = unchanged: (ensure) Start",
      "      options: verify { timeout, interval }",
      "      commands:",
      "        check:",
      "          $ true",
    ])
    expect(renderRecord(hostSession.hostRecord, "plan", 3)?.split("\n").slice(2, 6)).toStrictEqual([
      "      options:",
      "        verify:",
      "          timeout:  30s",
      "          interval: 2s",
    ])
  })

  it("should name input on read and inspect with -vv", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("cat >/dev/null", { input: "secret input" })
    await hostSession.host.inspect("cat >/dev/null", { input: "secret input" })

    expect(renderRecord(hostSession.hostRecord, "apply", 2)?.split("\n")).toStrictEqual([
      "a",
      "  · observed: (read) cat >/dev/null",
      "      options: input",
      "  · observed: (inspect) cat >/dev/null",
      "      options: input",
    ])
  })

  it("should show input as a stand-in on read and inspect with -vvv, never the input itself", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("cat >/dev/null", { input: "secret input" })
    await hostSession.host.inspect("cat >/dev/null", { input: "secret input" })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n")).toStrictEqual([
      "a",
      "  · observed: (read) cat >/dev/null",
      "      options:",
      "        input: <content>",
      "      output:",
      "        exit: 0",
      "  · observed: (inspect) cat >/dev/null",
      "      options:",
      "        input: <content>",
      "      output:",
      "        exit: 0",
    ])
  })

  it("should show input under the error when it's over the limit", async () => {
    const hostSession = await createSession()
    await attempt(async () => hostSession.host.read("cat", { input: "a".repeat(CONTENT_LIMIT_BYTES + 1) }))

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(1)).toStrictEqual([
      "  ! failed: (read) cat",
      "      failed to read 'cat' -> the input is 10 MB, above the 10 MB limit",
      "        options:",
      "          input: <content>",
    ])
  })

  it("should show sudo's value in an options block with -vvv, in place of the line", async () => {
    const { newPath } = await createSudoPaths()
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.file(newPath, "a\n", { sudo: true })

    expect(renderRecord(hostSession.hostRecord, "plan", 3)?.split("\n").slice(0, 6)).toStrictEqual([
      "a",
      `  ~ change: (file) ${newPath}`,
      "      options:",
      "        sudo: true",
      "      content: new file, 2 bytes",
      "      commands:",
    ])
  })

  it("should show each variable's value, lined up within its object, and mask each secret", async () => {
    const hostSession = await createSession()
    const options = { env: { URL: "u", PORT: "1" }, secretEnv: { LONG_TOKEN: "t" } }
    await hostSession.host.read("true", options)

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n")).toStrictEqual([
      "a",
      "  · observed: (read) true",
      "      options:",
      "        env:",
      "          URL:  u",
      "          PORT: 1",
      "        secretEnv:",
      "          LONG_TOKEN: [MASKED]",
      "      output:",
      "        exit: 0",
    ])
  })

  it("should line up a multi-line value's later lines under its first", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("true", { env: { KEY: "first\nsecond" } })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(2, 6)).toStrictEqual([
      "      options:",
      "        env:",
      "          KEY: first",
      "               second",
    ])
  })

  it("should show an empty value as a marker, and quote one with whitespace at either end", async () => {
    const hostSession = await createSession()
    await hostSession.host.read("true", { env: { EMPTY: "", PADDED: " a", PLAIN: "a" } })

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(2, 7)).toStrictEqual([
      "      options:",
      "        env:",
      "          EMPTY:  ''",
      "          PADDED: ' a'",
      "          PLAIN:  a",
    ])
  })

  // Skip this as root, because root can write to any directory, so the write wouldn't fail.
  it.skipIf(isRoot)(
    "should show a failed step's options block after its error and the failed command's output with -vvv",
    async () => {
      const { directory, newPath } = await createSudoPaths()
      await chmod(directory, 0o500)
      const { hostSession } = await createFakeSudoSession("apply")

      try {
        await attempt(async () => hostSession.host.file(newPath, "a\n", { sudo: true }))
        const lines = renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n")

        expect(lines?.slice(4, 6)).toStrictEqual(["        options:", "          sudo: true"])
      } finally {
        await chmod(directory, 0o755)
      }
    },
  )

  it("should name a step's own options with -vv, and show their values with -vvv, in plan too", async () => {
    const { newPath } = await createSudoPaths()
    const hostSession = await createSession("plan")
    await hostSession.host.file(newPath, "a\n", { validate: (tmp) => `test -s ${tmp}`, secret: true, overwrite: false })

    expect(renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n").slice(2, 3)).toStrictEqual([
      "      options: validate, secret, overwrite",
    ])
    expect(renderRecord(hostSession.hostRecord, "plan", 3)?.split("\n").slice(2, 6)).toStrictEqual([
      "      options:",
      `        validate:  test -s "$tmppath"`,
      "        secret:    true",
      "        overwrite: false",
    ])
  })

  it("should show the shell options before a step's own", async () => {
    const { newPath } = await createSudoPaths()
    const { hostSession } = await createFakeSudoSession("plan")
    await hostSession.host.file(newPath, "a\n", { sudo: true, overwrite: false })

    expect(renderRecord(hostSession.hostRecord, "plan", 2)?.split("\n")[2]).toBe("      options: sudo, overwrite")
  })

  it("should show link's force and ensure's verify when they're set", async () => {
    const directory = await makeTempDir()
    const linkPath = path.join(directory, "link")
    const hostSession = await createSession("plan")
    await hostSession.host.link(linkPath, directory, { force: true })
    await hostSession.host.ensure("Reboot", { want: true, check: "true", fix: "true", verify: false })

    const lines = renderRecord(hostSession.hostRecord, "plan", 3)?.split("\n")
    const linkLines = lines?.slice(1, 5)
    const ensureStart = lines?.indexOf("  = unchanged: (ensure) Reboot")
    const ensureLines = lines?.slice(ensureStart).slice(0, 3)

    expect([linkLines, ensureLines]).toStrictEqual([
      [
        `  ~ change: (link) ${linkPath}`,
        "      options:",
        "        force: true",
        `      target: new link to ${directory}`,
      ],
      ["  = unchanged: (ensure) Reboot", "      options:", "        verify: false"],
    ])
  })

  it("should show a failed validate's command in the options under the error", async () => {
    const { newPath } = await createSudoPaths()
    const hostSession = await createSession("apply")
    await attempt(async () => hostSession.host.file(newPath, "a\n", { validate: (tmp) => `false ${tmp}` }))

    expect(renderRecord(hostSession.hostRecord, "apply", 3)?.split("\n").slice(3, 5)).toStrictEqual([
      "        options:",
      `          validate: false "$tmppath"`,
    ])
  })

  it("should leave out options the step didn't set", async () => {
    const { newPath } = await createSudoPaths()
    const hostSession = await createSession("plan")
    await hostSession.host.read("true", { env: {}, secretEnv: {} })
    await hostSession.host.file(newPath, "a\n", { sudo: false })

    expect(renderRecord(hostSession.hostRecord, "plan", 3)).not.toContain("options")
  })
})
