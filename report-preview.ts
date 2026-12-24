import { chmod, mkdir, mkdtemp, rm, symlink } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import process from "node:process"

// Prints each distinct piece of the report, and the combinations of pieces that matter, to inspect the output by eye.
// It uses as few hosts and steps as it can, so it shows each piece once, not every wording or error message.
// `plan` shows what only shows in `plan`, `apply` the rest, `prompts` the prompts to type at, and `errors` tsinfra's
// own errors. Run `bun report-preview.ts --help` for its passes and flags, and set `NO_COLOR=1` to see it without colors.
// It runs the hosts in a child process with a temp `HOME`, so their saved state never lands in the real home, and a
// fake `sudo` first on `PATH`, which accepts only the password `tsinfra`, so a prompt never reaches the real one.
import { argument, choice, message, object, option } from "@optique/core"
import { defineProgram } from "@optique/core/program"
import { run } from "@optique/run"
import bun, { spawn } from "bun"
import pc from "picocolors"
import { err, isErr } from "ts-explicit-errors"

import { ERROR_THEME, printTsinfraError } from "#cli/errors.ts"
import { getExitCode } from "#cli/exit-code.ts"
import { createProgressDisplay } from "#cli/progress.ts"
import { createTerminal } from "#cli/terminal.ts"
import type { HostFunction, HostSudo } from "#core/hosts/host.ts"
import { finishHosts, initializeHosts } from "#core/hosts/prepare.ts"
import { runHost } from "#core/hosts/run.ts"
import type { HostRecord } from "#core/recorder/records/host.ts"
import { createHostRecord } from "#core/recorder/records/host.ts"
import { createConvergeStepRecord, createDirectStepRecord } from "#core/recorder/records/step.ts"
import type { CliContext } from "#core/session/context.ts"
import type { RecordWant } from "#core/session/handlers/shared/ensure/comparison/record.ts"
import {
  GROUP_DIRECTORY_MODE,
  PRIVATE_FILE_MODE,
  PUBLIC_FILE_MODE,
} from "#core/session/handlers/shared/filesystem/attributes/mode.ts"
import type { ReadTools } from "#core/session/handlers/tools.ts"
import type { Terminal } from "#core/terminal.ts"
import { CommandExitError } from "#core/transport/command-exit-error.ts"
import { runLocal } from "#core/transport/local.ts"
import type { Mode } from "#mode.ts"
import { renderHostBlock } from "#report.ts"
import { toShownHostBlock } from "#report/filter.ts"
import type { HostBlock } from "#report/host-block.ts"
import { toHostBlock } from "#report/host-block.ts"
import { renderSummary } from "#report/summary.ts"
import type { Verbosity } from "#report/verbosity.ts"
import { toVerbosity } from "#report/verbosity.ts"

/** The preview's passes, in the order it runs them. */
const PREVIEW_PASSES = ["plan", "apply", "prompts", "errors"] as const

/** One run of the preview, which prints one section of its output. */
type PreviewPass = (typeof PREVIEW_PASSES)[number]

/** A pass that runs hosts, which is every pass but `errors`. */
type HostPass = Exclude<PreviewPass, "errors">

interface Scenario {
  name: string
  target: string
  pass: HostPass
  /** The host's `sudo` option. Defaults to `false`. */
  sudo?: HostSudo
  fn: HostFunction
}

// A 12-line config, and the version the script wants, with two changes far enough apart to make two hunks.
const CONFIG_LINES = Array.from({ length: 12 }, (_, index) => `setting_${index + 1} = default`)
const WANTED_CONFIG_LINES = CONFIG_LINES.map((line, index) =>
  index === 1 || index === 10 ? line.replace("default", "tuned") : line,
)

// Pick a group the user is in besides their own, so a `group:` row can change in `apply` without root.
const OTHER_GROUP_ID = process.getgroups?.().find((gid) => gid !== os.userInfo().gid) ?? os.userInfo().gid

/**
 * Returns the example hosts, with markers in `dir` so `apply` can make and see real changes. A host stops at its first
 * failure, so each failure has a host of its own, and every piece that needs no failure is on `statuses` or
 * `elements`.
 */
const createScenarios = (dir: string): Scenario[] => {
  const marker = (file: string) => path.join(dir, file)
  const touchStep = (file: string) => ({
    want: true,
    check: `test -f '${marker(file)}'`,
    fix: `touch '${marker(file)}'`,
  })
  // Write `lines` to a marker until it exists, so the check reads `fallback` before the fix and the marker after it.
  const linesStep = (file: string, fallback: string, wanted: string) => ({
    want: wanted,
    check: `cat '${marker(file)}' 2>/dev/null || ${fallback}`,
    fix: `printf '%s' '${wanted === "" ? "" : `${wanted}\n`}' > '${marker(file)}'`,
  })
  // Return `got` until a marker exists, so the check finds `got` before the fix and `want` after it.
  const recordStep = (file: string, want: RecordWant, got: RecordWant) => ({
    want,
    check: async ({ read }: ReadTools) =>
      (await read(`cat '${marker(file)}' 2>/dev/null || true`)) === "done" ? want : got,
    fix: `echo done > '${marker(file)}'`,
  })
  // Count the check's runs in a marker, and match from the `matchAt`th, so a prompt waits that many checks.
  const countedCheck = (file: string, matchAt: number) =>
    `n=$(( $(cat '${marker(file)}' 2>/dev/null || echo 0) + 1 )); echo "$n" > '${marker(file)}'; [ "$n" -ge ${matchAt} ]`

  return [
    {
      // `~ change`, `? waiting` with a `needs` reason naming two steps, a waiting `sudo: true` file, whose options line
      // shows from `-v` without calling sudo, the waiting count, and the plan reminder. An always run next to the change
      // shows only from `-v`, and stays out of the summary's count. A `manual` with no fix shows `will prompt:`, its
      // later line under its first, and one with a fix `may prompt:`, both counted in the summary.
      name: "plan",
      target: "@local",
      pass: "plan",
      fn: async (h) => {
        const brew = await h.ensure("Install brew packages", touchStep("brew"))
        const fish = await h.ensure("Install fish", { needs: [brew], ...touchStep("fish") })
        await h.ensure("Install editor plugins", { needs: [brew, fish], ...touchStep("editor") })
        await h.file(marker("sudo-conf"), "a\n", { needs: [brew], sudo: true })
        await h.run("Prune docker", { after: "always", command: "true" })
        await h.manual("Grant Full Disk Access", {
          want: true,
          check: `test -f '${marker("disk-access")}'`,
          prompt: "In System Settings, open Privacy & Security, then Full Disk Access,\nand turn on Terminal.",
        })
        await h.manual("Set file handlers", { ...touchStep("handlers"), prompt: "Approve the prompts macOS shows." })
      },
    },
    {
      // An always run alone, which shows no block, only `unchanged` in the summary, and `> always` from `-v`.
      name: "always",
      target: "@local",
      pass: "plan",
      fn: async (h) => {
        await h.run("Prune docker", { after: "always", command: "true" })
      },
    },
    {
      // One bare step for each status `apply` shows, and the summary's count. Host logs between the steps: a multi-line
      // warning at every level, its later lines lined up under its first, and an info from level 1. The changed step's
      // logs: rows under it, each once, then every one among its commands from `-vv`, under its phase at `-vvv`. Its check
      // logs an info on both passes and a warning only after the fix, and its fix logs an info. A run's output, one line
      // and one past the line limit, after its note.
      name: "statuses",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        const keyPath = marker("api-key")
        const apiKey = await h.ensure("Set the API key", {
          want: true,
          check: async ({ inspect }) => {
            h.log.info("checking /etc/sonarr/env")
            const { exitCode } = await inspect(`test -f '${keyPath}'`)
            if (exitCode === 0) h.log.warn("/etc/sonarr/env also sets API_KEY, and it wins")
            return exitCode === 0
          },
          fix: async ({ exec }) => {
            h.log.info("writing the key")
            await exec(`touch '${keyPath}'`)
          },
        })
        await h.run("Restart sonarr", { after: [apiKey], command: "echo 'sonarr restarted'" })
        await h.run("Prune docker", { after: "always", command: "seq -f 'deleted image %g' 14" })
        h.log.info("Debian 11, so the Incus setup is skipped")
        h.log.warn("the old unit is still there\nremove it by hand")
        await h.ensure("Install git", { want: true, check: "true", fix: "true" })
        await h.read("uname -m")
      },
    },
    {
      // Every detail on steps that succeed. `ensure` strings: multi-line `got:` and `want:` rows, a row left out when
      // its side has nothing the other lacks, `''` for a line and a value, and a quoted trailing space. `ensure` sets:
      // `missing:` and `extra:` rows. `ensure` lists: a diff for a reorder, and `want: []` with what the check found under
      // `found:`. An empty record `want` with the keys the check found. `ensure` records: a row per key that differs, with
      // `(none)` for a key only one side has, and a record too big to show, which becomes a limit note below `-v`. From
      // `-v`, under its keys, a nested record's rows, a nested list's diff, a nested set's rows, and two kinds of value
      // on one row.
      // `file`: a diff with two hunks, `mode:` and a numeric `group:`, and a content description for a new file and a
      // secret one. `link`: a new link with a missing target and its warning, a link that was already right with the
      // same warning, and a changed target with a `target mode:` row under it. `dir`: a new directory with `exists:`, and
      // `mode:` and a numeric `group:` against `(none)`.
      // A read with `env`, `secretEnv`, `path`, and `input`, with a multi-line, an empty, a padded, and a masked value,
      // a list, and the input as a muted stand-in at `-vvv`.
      // Commands at `-vv`, with the tools that ran them and a tool call's options, and their phases, output, labels, and
      // the tool call's option values at `-vvv`.
      // An `ensure` that waits for its fix to take effect: how many times it checked from `-v`, with its check's log once
      // as a row, its wait's `timeout` and `interval` named by tsinfra from `-vv` and as durations at `-vvv`, two runs of
      // repeated checks as one line each, with a check that differs between them, from `-vv`, and numbered check
      // headings at `-vvv`.
      name: "elements",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        await bun.write(marker("app.conf"), `${CONFIG_LINES.join("\n")}\n`)
        await chmod(marker("app.conf"), 0o600)
        await bun.write(marker("token"), "old-token\n")
        await bun.write(marker("old-dotfile"), "set -x EDITOR nano\n")
        await symlink(marker("missing-dotfile"), marker("broken-link"))
        await bun.write(marker("netrc"), "machine example.com\n")
        await chmod(marker("netrc"), 0o644)
        await symlink(marker("old-dotfile"), marker("netrc-link"))

        await h.ensure(
          "Upgrade packages (string want)",
          linesStep("outdated", String.raw`printf 'fd\n\nripgrep \n'`, ""),
        )
        await h.ensure(
          "Install packages (string want)",
          linesStep("installed", String.raw`printf 'fd\njq\n'`, "fd\njq\nripgrep"),
        )
        await h.ensure("Sync the package list (set want)", {
          want: new Set(["fd", "jq", "ripgrep"]),
          check: String.raw`cat '${marker("package-list")}' 2>/dev/null || printf 'zsh\nfd\nbat\n'`,
          fix: async ({ exec }, { missing, extra }) => {
            await exec(`echo 'installing ${missing.join(" ")}, removing ${extra.join(" ")}'`, { maskOutput: true })
            await exec(`cat > '${marker("package-list")}'`, { input: "fd\njq\nripgrep\n" })
          },
        })
        await h.ensure("Set the search domains (list want)", {
          want: ["lan", "home.arpa"],
          check: String.raw`cat '${marker("search-domains")}' 2>/dev/null || printf 'home.arpa\nlan\n'`,
          fix: async ({ exec }, { got }) => {
            await exec(`echo 'reordering ${got.join(" ")}'`)
            await exec(String.raw`printf 'lan\nhome.arpa\n' > '${marker("search-domains")}'`)
          },
        })
        await h.ensure("Upgrade brew packages (empty list want)", {
          want: [],
          check: `cat '${marker("outdated-list")}' 2>/dev/null || printf 'node\\npython\\n'`,
          fix: `: > '${marker("outdated-list")}'`,
        })
        await h.ensure("Clear the caches (empty record want)", {
          want: {},
          check: async ({ read }) =>
            (await read(`cat '${marker("caches")}' 2>/dev/null || echo stale`)) === "stale"
              ? { npm: "1.2 GB", pip: "300 MB" }
              : {},
          fix: `: > '${marker("caches")}'`,
        })
        await h.ensure("Sync the versions (record want)", {
          want: { zx: "8.8.1", pnpm: "11.2.0", fd: "10.0.0" },
          check: async ({ read }) => {
            const listing = await read(
              `cat '${marker("versions")}' 2>/dev/null || echo 'typescript=5.9.2 pnpm=11.1.0 fd=10.0.0'`,
            )
            return Object.fromEntries(
              listing.split(" ").map((entry) => {
                const [name = "", version = ""] = entry.split("=")
                return [name, version] as const
              }),
            )
          },
          fix: `echo 'zx=8.8.1 pnpm=11.2.0 fd=10.0.0' > '${marker("versions")}'`,
        })
        await h.ensure(
          "Configure the container (record want)",
          recordStep(
            "container",
            {
              image: "sonarr:4.0.15",
              // oxlint-disable-next-line unicorn/no-null - a record want can hold null
              env: { TZ: "America/New_York", PUID: 1000, LOG_LEVEL: null },
              labels: { traefik: { enable: true, http: { port: 8989 } } },
              network: { ports: ["80:80", "8990:8989"], dns: ["1.1.1.1", "9.9.9.9"] },
              args: ["--port", "8989", "--log", "info", "--data", "/data", "--branch", "main"],
              volumes: [
                { host: "/data", container: "/tv" },
                { host: "/config", container: "/config", readOnly: true },
              ],
              groups: new Set(["media", "docker"]),
              aliases: new Set(["sonarr"]),
              devices: [],
            },
            {
              image: "sonarr:4.0.14",
              env: { TZ: "UTC", LOG_LEVEL: "info", DEBUG: "1" },
              network: { ports: ["80:80", "8989:8989"] },
              args: ["--port", "8989", "--log", "debug", "--data", "/data", "--branch", "develop"],
              volumes: [
                { host: "/data", container: "/tv" },
                { host: "/config", container: "/config" },
              ],
              groups: new Set(["media", "wheel"]),
              aliases: ["sonarr"],
              capabilities: new Set(["NET_ADMIN"]),
            },
          ),
        )

        await h.file(marker("app.conf"), `${WANTED_CONFIG_LINES.join("\n")}\n`, {
          mode: PUBLIC_FILE_MODE,
          group: OTHER_GROUP_ID,
        })
        await h.file(marker("new.conf"), "enabled = true\n")
        await h.file(marker("token"), "new-token\n", { secret: true })

        await h.link(marker("new-link"), marker("missing-config "))
        await h.link(marker("broken-link"), marker("missing-dotfile"))
        await h.link(marker("netrc-link"), marker("netrc"), { targetAttributes: { mode: PRIVATE_FILE_MODE } })

        await h.dir(marker("data/sonarr"), { mode: GROUP_DIRECTORY_MODE, group: OTHER_GROUP_ID })

        await h.read(String.raw`printf '%s\n' "$URL" "$NOTES"; wc -l; echo 'a warning on stderr' >&2`, {
          env: { URL: "https://example.com", NOTES: "first line\nsecond line", EMPTY: "", PADDED: " padded" },
          secretEnv: { TOKEN: "s3cret-token" },
          path: ["/opt/go/bin", "~/.bun/bin"],
          input: "first line\nsecond line\n",
        })

        // Write a status command that counts its runs, so the checks after the fix print `waiting` 3 times, `starting` 3
        // times, then `ready`.
        const exporterStatus = marker("exporter-status")
        const startCount = marker("start-count")
        await bun.write(
          exporterStatus,
          `n=$(( $(cat '${startCount}' 2>/dev/null || echo 0) + 1 ))\necho "$n" > '${startCount}'\nif [ "$n" -ge 8 ]; then echo ready; elif [ "$n" -ge 5 ]; then echo starting; else echo waiting; fi\n`,
        )
        await h.ensure("Start the exporter", {
          want: "ready",
          check: async ({ read }) => {
            h.log.info("checking the exporter")
            return read(`sh '${exporterStatus}'`)
          },
          fix: "true",
          verify: { timeout: 5000, interval: 100 },
        })
      },
    },
    {
      // A wait whose time ran out, with how many times it checked at every level, and its checks from `-vv` as the first
      // one, one line for the rest that repeated it, and the last one.
      name: "timed-out-wait",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        await h.ensure("Start the exporter", {
          want: "ready",
          check: "echo waiting",
          fix: "true",
          verify: { timeout: 500, interval: 50 },
        })
      },
    },
    {
      // A step whose verification failed, with italic exit codes. Its fix ran several commands, one of which
      // wrote to stderr, so the fix gets a note. The check after it ran one multi-line command, so it gets a `command:`
      // row, with the command's later lines lined up, then a `stdout:` and a `stderr:` row.
      name: "verification-failed",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        await h.ensure("Enable the app", {
          want: true,
          check: "echo 'checking the app'\necho 'appctl: the app is disabled' >&2\nexit 1",
          fix: async ({ exec }) => {
            await exec("echo 'appctl: warning: config is read-only' >&2")
            await exec("true")
          },
        })
      },
    },
    {
      // A fix that fails, with the failed command's stdout past the line limit after its note, its stderr with a
      // `secretEnv` value as `[MASKED]`, the step log it logged first, and from `-v`, the values from before the fix under
      // their note, as italic booleans.
      name: "failed-fix",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        await h.ensure("Rotate the token", {
          want: true,
          check: async ({ inspect }) => (await inspect("false")).exitCode === 0,
          fix: async ({ exec }) => {
            h.log.info("rotating the token")
            await exec('seq -f "checked token %g" 18; echo "the token $TOKEN was rejected" >&2; exit 1')
          },
          secretEnv: { TOKEN: "s3cret-token" },
        })
      },
    },
    {
      // A link that fails to write, because its directory is read-only, with the warning it found before it failed. As
      // root, the write works, so it shows as a change with its warning.
      name: "failed-link",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        const readOnlyDir = marker("read-only")
        await mkdir(readOnlyDir)
        await chmod(readOnlyDir, 0o555)
        await h.link(path.join(readOnlyDir, "link"), marker("missing-target"))
      },
    },
    {
      // A failure no step owns, as `(host fn)` with no target and its note, after a step that changed.
      name: "host-fn",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        await h.ensure("Install Caddy", touchStep("throws"))
        throw new Error("the API token is missing")
      },
    },
    {
      // A `manual` that can't prompt, because the pass has no terminal, which shows only its error.
      name: "no-terminal",
      target: "@local",
      pass: "apply",
      fn: async (h) => {
        await h.manual("Grant Full Disk Access", {
          want: true,
          check: "false",
          prompt: "In System Settings, open Privacy & Security, then Full Disk Access, and turn on Terminal.",
        })
      },
    },
    {
      // Two hosts that prompt one after the other, to try the right password, a wrong one, three wrong ones, and Ctrl-D.
      name: "first-prompt",
      target: "@local",
      pass: "prompts",
      sudo: true,
      fn: async (h) => {
        await h.read("true")
      },
    },
    {
      name: "second-prompt",
      target: "@local",
      pass: "prompts",
      sudo: true,
      fn: async (h) => {
        await h.read("true")
      },
    },
    {
      // A `manual` whose fix is enough, which never prompts and shows no prompt. One with no fix, a two-line prompt, and
      // a `secretEnv` value in it as `[MASKED]`, whose check matches at the second Enter, so the first says verification
      // failed. One with a fix that isn't enough and `autoVerify`, whose check matches on its own after about 3
      // seconds. The progress line stays above each prompt, and `prompted:` and the summary's count follow.
      name: "manual",
      target: "@local",
      pass: "prompts",
      fn: async (h) => {
        await h.manual("Set file handlers", { ...touchStep("handlers"), prompt: "Approve the prompts macOS shows." })
        await h.manual("Sign in to the app", {
          want: true,
          check: countedCheck("sign-in-checks", 3),
          prompt: "Paste the token s3cret-token into the app's settings,\nthen press Enter, twice.",
          secretEnv: { TOKEN: "s3cret-token" },
        })
        await h.manual("Approve the login item", {
          want: true,
          check: countedCheck("login-item-checks", 5),
          fix: "true",
          prompt: "Wait, and it verifies on its own.",
          autoVerify: { interval: 1000 },
        })
      },
    },
    {
      // A run with a prompt after a change, whose shortcut asks for Enter when the work is done, and says `done` at
      // Enter. Its `prompted:` shows under its `> triggered` line.
      name: "prompt-run",
      target: "@local",
      pass: "prompts",
      fn: async (h) => {
        const shell = await h.ensure("Set the login shell", touchStep("login-shell"))
        await h.run("Log out and back in", {
          after: [shell],
          prompt: "Log out and back in so the new shell takes effect.",
        })
      },
    },
    {
      // A `manual` whose `autoVerify` timeout runs out, with its warning on the terminal, then its failure with
      // `prompted:`.
      name: "manual-timeout",
      target: "@local",
      pass: "prompts",
      fn: async (h) => {
        await h.manual("Grant Full Disk Access", {
          want: true,
          check: "false",
          prompt: "Wait 5 seconds, and the step times out.",
          autoVerify: { interval: 1000, timeout: 5000 },
        })
      },
    },
  ]
}

/**
 * Returns a host with a warning for each fact tsinfra has no name for, as a record, because preparation reads the facts
 * before the script runs. It shows the host's options from `-vv`, with their values at `-vvv` and a `password` named by
 * tsinfra, then each warning with its report request, then "empty script", because it has no entries.
 */
const createUnknownFactRecord = (): HostRecord => ({
  ...createHostRecord("unknown-fact", "pi.lan"),
  options: {
    sudo: { password: "[MASKED]" },
    env: { EDITOR: "vim" },
    secretEnv: { TOKEN: "[MASKED]" },
    path: ["~/.bun/bin", "/opt/go/bin"],
  },
  warnings: [
    { kind: "unknownFact", fact: "platform", value: "freebsd" },
    { kind: "unknownFact", fact: "arch", value: "armv7l" },
  ],
})

/**
 * Returns a host that picks up after an earlier apply that didn't finish, then can't clear its saved state, as a
 * record, because it takes two applies on one host, and failing the delete takes a directory where the saved state file
 * goes. It shows the host's note, `^ resume`, a run only open changes triggered with its reason, and `(saved state)`
 * with the host's target and its note.
 */
const createResumeRecord = (): HostRecord => ({
  ...createHostRecord("resume", "web.lan"),
  entries: [
    { ...createConvergeStepRecord("/etc/caddy/Caddyfile", "file"), status: "resume" },
    { ...createDirectStepRecord("Restart caddy", "run"), status: "ranFromOpenChanges" },
  ],
  failure: {
    kind: "saved state",
    error: err(
      "failed to delete the saved state in '/home/alice/.tsinfra/state/resume.json'",
      new CommandExitError(
        {
          stdout: "",
          stderr: "rm: cannot remove '/home/alice/.tsinfra/state/resume.json': Is a directory\n",
          exitCode: 1,
        },
        "saved state delete",
      ),
    ),
    hints: [],
  },
})

const SSH_CONNECTION_ERROR = err(
  "failed to run the command over ssh",
  new CommandExitError({ stdout: "", stderr: "Host key verification failed.\r\n", exitCode: 255 }, "ssh connection"),
)

/**
 * Returns a host whose preparation failed with hints, as a record, because the ssh hints need a real ssh setup. It
 * shows `(preparation)` and the host's target, and from `-vv`, the commands preparation ran, by their labels. At
 * `-vvv`, the command ssh couldn't run shows its error in place of its output.
 */
const createHintsRecord = (): HostRecord => ({
  ...createHostRecord("hints", "web.lan"),
  preparationCommands: [
    {
      kind: "command",
      cmd: "ssh -G -T -- web.lan",
      label: "ssh config",
      toolCall: undefined,
      output: undefined,
    },
    {
      kind: "command",
      cmd: String.raw`printf '%s\n' "$HOME"`,
      label: "home directory",
      toolCall: undefined,
      output: SSH_CONNECTION_ERROR,
    },
  ],
  failure: {
    kind: "preparation",
    error: err("failed to read the SSH user's home directory", SSH_CONNECTION_ERROR),
    hints: [{ kind: "unknownHostKey", target: "web.lan" }, { kind: "sudoOption" }],
  },
})

/** What sets a host pass apart from the others. */
interface HostPassRules {
  mode: Mode
  /** Said in the pass's title, like how to answer its prompts. */
  titleNote: string | undefined
  /** Whether its steps prompt, so `apply` shows a step that fails without a terminal. */
  canPrompt: boolean
  /** Hosts that can't run for real, printed as records after the hosts that ran. */
  createRecords: () => HostRecord[]
}

const HOST_PASS_RULES: Record<HostPass, HostPassRules> = {
  plan: { mode: "plan", titleNote: undefined, canPrompt: false, createRecords: () => [] },
  apply: {
    mode: "apply",
    titleNote: undefined,
    canPrompt: false,
    createRecords: () => [createUnknownFactRecord(), createResumeRecord(), createHintsRecord()],
  },
  prompts: { mode: "apply", titleNote: "fake sudo, password 'tsinfra'", canPrompt: true, createRecords: () => [] },
}

// Fail `-n`, and with `-S` accept only `tsinfra`, printing what real sudo prints for one wrong try.
const FAKE_SUDO = [
  "#!/bin/sh",
  "if [ \"$1\" = -n ]; then echo 'sudo: a password is required' >&2; exit 1; fi",
  "read -r password",
  '[ "$password" = tsinfra ] && exit 0',
  String.raw`printf 'Sorry, try again.\n\nsudo: no password was provided\nsudo: 1 incorrect password attempt\n' >&2`,
  "exit 1",
].join("\n")

/** A host's full block, for the exit code, and the part of it that shows, for the summary. */
interface PrintedHostBlock {
  hostBlock: HostBlock
  shownHostBlock: HostBlock
}

/** Prints a host's block, if it has one at `verbosity`, and returns its blocks for the summary and the exit code. */
const printHostBlock = (hostRecord: HostRecord, mode: Mode, verbosity: Verbosity): PrintedHostBlock => {
  const hostBlock = toHostBlock(hostRecord, mode)
  const shownHostBlock = toShownHostBlock(hostBlock, verbosity)
  const renderedHostBlock = renderHostBlock(shownHostBlock, { verbosity })
  if (renderedHostBlock) console.log(`${renderedHostBlock}\n`)
  return { hostBlock, shownHostBlock }
}

/**
 * Runs the scenarios of one pass at `verbosity`, and prints each block, the summary, and the exit code the CLI would
 * return. Wires the progress line and the terminal the way `cli/run.ts` does, so a prompt looks the way it does in the
 * CLI. Prints the pass's records after the hosts that ran.
 */
const previewHostPass = async (pass: HostPass, verbosity: Verbosity) => {
  const { mode, titleNote, canPrompt, createRecords } = HOST_PASS_RULES[pass]
  const dir = await mkdtemp(path.join(os.tmpdir(), "tsinfra-preview-"))
  try {
    const verbosityFlag = verbosity > 0 ? ` -${"v".repeat(verbosity)}` : ""
    const titleNoteText = titleNote === undefined ? "" : ` (${titleNote})`
    console.log(pc.cyan(pc.bold(`==== tsinfra ${mode}${verbosityFlag}${titleNoteText} ====`)))
    console.log()

    const scenarios = createScenarios(dir).filter((scenario) => scenario.pass === pass)
    const loadedHosts = scenarios.map((scenario) =>
      Object.assign(scenario, { options: { sudo: scenario.sudo ?? false, env: {}, secretEnv: {}, path: [] } }),
    )
    const progressDisplay = createProgressDisplay(mode)
    progressDisplay.showPreparing(loadedHosts.length)
    const hostInitializations = await initializeHosts(loadedHosts)
    // Clear the progress line before finishing, because a sudo password prompt can start there.
    progressDisplay.clear()
    const hostEntries = await finishHosts(hostInitializations)

    const cliTerminal = createTerminal(progressDisplay)
    const terminal: Terminal = { ...cliTerminal, canPrompt: canPrompt && cliTerminal.canPrompt }
    const cliContext: CliContext = { mode, terminal, showRunningStep: progressDisplay.showStep }
    const printedHostBlocks: PrintedHostBlock[] = []
    for (const hostEntry of hostEntries) {
      progressDisplay.showHost(hostEntry.hostRecord.name)
      // oxlint-disable-next-line no-await-in-loop - hosts run one at a time, the same as the CLI
      const hostRecord = await runHost(cliContext, hostEntry)
      progressDisplay.clear()
      printedHostBlocks.push(printHostBlock(hostRecord, mode, verbosity))
    }
    const recordHostBlocks = createRecords().map((hostRecord) => printHostBlock(hostRecord, mode, verbosity))
    printedHostBlocks.push(...recordHostBlocks)

    const shownHostBlocks = printedHostBlocks.map(({ shownHostBlock }) => shownHostBlock)
    const hostBlocks = printedHostBlocks.map(({ hostBlock }) => hostBlock)
    console.log(renderSummary(shownHostBlocks, mode))

    console.log(pc.dim(`\nexit code ${getExitCode(hostBlocks, mode)}`))
    console.log()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Prints the kind of error tsinfra itself reports on stderr, outside any host's block. */
const previewOwnErrors = () => {
  console.log(pc.cyan(pc.bold("==== tsinfra's own errors (stderr) ====")))
  console.log()
  printTsinfraError(
    err("failed to load hosts:\nfailed to load host 'a' -> default must be an object (was missing)", undefined),
  )
  console.log()
}

// Run each pass by its name, so the passes the command line names run in the order `PREVIEW_PASSES` lists.
const PASS_PREVIEWS: Record<PreviewPass, (verbosity: Verbosity) => Promise<void> | void> = {
  plan: async (verbosity) => previewHostPass("plan", verbosity),
  apply: async (verbosity) => previewHostPass("apply", verbosity),
  prompts: async (verbosity) => previewHostPass("prompts", verbosity),
  errors: previewOwnErrors,
}

const DEFAULT_PASSES: PreviewPass[] = ["plan", "apply", "errors"]

const parser = object({
  verbosity: option("-v", "--verbose", {
    description: message`Show more of each host's output, like the CLI. Use -vv and -vvv to show even more`,
  })
    .multiple()
    .map((flags) => toVerbosity(flags.length)),
  passes: argument(choice(PREVIEW_PASSES, { metavar: "PASS" }), {
    description: message`A pass to run (default: plan, apply, and errors). prompts waits for you to type at its prompts`,
  }).multiple(),
})

const program = defineProgram({
  parser,
  metadata: {
    name: "report-preview.ts",
    brief: message`Print every piece of tsinfra's report, by running example hosts`,
  },
})

// Set this variable only in the child, so it tells the child to run the passes, and where its fake `sudo` is.
const FAKE_SUDO_PATH_VARIABLE = "TSINFRA_PREVIEW_FAKE_SUDO"

/**
 * Runs this script again in a child process, with a temp `HOME` and a fake `sudo` first on `PATH`, and returns the
 * child's exit code. Sets them when the child starts, because a command gets the environment tsinfra started with.
 * Passes the child every argument, so it runs the same passes at the same level.
 */
const previewInChild = async (): Promise<number> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tsinfra-preview-home-"))
  try {
    const fakeSudoPath = path.join(dir, "bin", "sudo")
    await bun.write(fakeSudoPath, `${FAKE_SUDO}\n`)
    await chmod(fakeSudoPath, 0o755)

    const child = spawn([process.execPath, import.meta.path, ...process.argv.slice(2)], {
      env: {
        ...process.env,
        PATH: `${path.dirname(fakeSudoPath)}:${process.env["PATH"]}`,
        HOME: dir,
        [FAKE_SUDO_PATH_VARIABLE]: fakeSudoPath,
      },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    })
    return await child.exited
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Runs `passes` in the child that `previewInChild` starts. Stops before any pass if the fake `sudo` isn't found. */
const runPasses = async (passes: readonly PreviewPass[], verbosity: Verbosity): Promise<number> => {
  const foundSudo = await runLocal("command -v sudo")
  if (isErr(foundSudo) || foundSudo.stdout.trim() !== process.env[FAKE_SUDO_PATH_VARIABLE]) {
    printTsinfraError(
      err("the preview's fake sudo isn't first on PATH, so it stopped before running real sudo", undefined),
    )
    return 1
  }

  const orderedPasses = PREVIEW_PASSES.filter((pass) => passes.includes(pass))
  for (const pass of orderedPasses) {
    // oxlint-disable-next-line no-await-in-loop - passes print one after the other
    await PASS_PREVIEWS[pass](verbosity)
  }
  return 0
}

const main = async (): Promise<number> => {
  // Parse in the parent too, so help and usage errors print without starting the child.
  const { verbosity, passes } = run(program, { help: "option", theme: ERROR_THEME })
  if (process.env[FAKE_SUDO_PATH_VARIABLE] === undefined) return previewInChild()

  const selectedPasses = passes.length === 0 ? DEFAULT_PASSES : passes
  return runPasses(selectedPasses, verbosity)
}

process.exitCode = await main()
