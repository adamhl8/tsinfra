# Roadmap

What tsinfra does next, what it plans to do, what's still undecided, what might come later, and what was ruled out. The rest of the docs describe tsinfra as it is.

<!-- toc -->

- [Next](#next)
  - [Manual steps](#manual-steps)
  - [More integrations](#more-integrations)
- [Planned](#planned)
  - [Running hosts in parallel](#running-hosts-in-parallel)
  - [Live progress](#live-progress)
  - [Reboot](#reboot)
  - [Tasks](#tasks)
  - [Diagnostic logs](#diagnostic-logs)
  - [The `shell` host option](#the-shell-host-option)
  - [Ordering between hosts](#ordering-between-hosts)
  - [Interactive commands](#interactive-commands)
  - [Waiting inside a fix](#waiting-inside-a-fix)
  - [Update warnings](#update-warnings)
- [Follow-ups](#follow-ups)
- [Open questions](#open-questions)
  - [Integrations worth shipping](#integrations-worth-shipping)
  - [Dependencies between integrations](#dependencies-between-integrations)
  - [Following symlinks in `file`](#following-symlinks-in-file)
  - [Files over 10 MB](#files-over-10-mb)
  - [`fsync` before the rename](#fsync-before-the-rename)
  - [Backups of replaced files](#backups-of-replaced-files)
  - [Steps side by side within a host](#steps-side-by-side-within-a-host)
- [Ideas](#ideas)
  - [Integration ideas](#integration-ideas)
  - [Integration notes](#integration-notes)
  - [Maybe later](#maybe-later)
  - [Removed resources](#removed-resources)
- [Rejected](#rejected)

<!-- tocstop -->

## Next

In the order they'll be built.

### Manual steps

For work no command can do: pressing a pairing button, a login URL from `tailscale up`, an App Store sign-in for `mas`, a macOS permission like Full Disk Access, approving a macOS prompt, a setting only a GUI can change, or logging out and back in after a change.

A person's work gets the same split as tsinfra's, by what decides whether the step acts, a check or a trigger:

|                   | tsinfra does it      | a person does it                                    |
| ----------------- | -------------------- | --------------------------------------------------- |
| a check decides   | `ensure` with `fix`  | `manual` with `prompt`, and an optional `fix` first |
| a trigger decides | `run` with `command` | `run` with `prompt`                                 |

- **`h.manual` is for work a check can see,** like a permission, an approval, or a sign-in.
- **A run with `prompt` is for work nothing can see,** like logging out and back in, and for one action that covers several changes, like one logout after several steps.

`ensure` doesn't change. An earlier design put a `manual` option on `ensure`, and its `fix`, `manual`, and `verify` combined into cases with different rules. `verify: false` with `manual` also lost the person's work when an apply was interrupted, because nothing checked it.

```ts
interface ManualOptions<T extends WantOf<T>> extends NeedsOptions, EnvOptions {
  want: T
  check: Check<T>
  fix?: Fix<T> // what tsinfra does first, which may be enough on its own
  prompt: string // what the person does
  poll?: boolean | { interval?: number; timeout?: number } // default false: it checks only at Enter
}

type RunOptions =
  | (EnvOptions & { after: RunTrigger; command: string | ((tools: ChangeTools) => Promise<void>) })
  | { after: RunTrigger; prompt: string }
```

```ts
await h.manual("Grant Full Disk Access to Terminal", {
  want: true,
  check: "ls ~/Library/Mail",
  prompt: "In System Settings, open Privacy & Security, then Full Disk Access, and turn on Terminal.",
  poll: true,
})

const shell = await h.ensure("Set the login shell", { ... })
await h.run("Log out and back in", { after: [shell], prompt: "Log out and back in so the new shell takes effect." })
```

A script that leaves out `prompt` on `h.manual`, or gives a run both `command` and `prompt` or neither, gets a type error, and validation refuses it for a script that gets past the types.

**`h.manual` is an `ensure` where a mismatch after the fix goes to a person instead of failing the step.** When the check differs, it runs its fix if it has one, then asks if the check still differs, until the check matches:

- **A fix that's enough never asks,** so a host whose fix works still applies unattended. A step with no fix asks right after the check before.
- **Enter runs a check.** A match moves on, and a mismatch says the check still differs and asks again, so pressing Enter before a change lands costs nothing. The prompt doesn't show what the check found, because only the report formats a comparison. A step that fails shows its last check's values, as an `ensure` does.
- **`poll` also checks every `interval`,** 2 seconds by default, and moves on as soon as the check matches, without you going back to the terminal, the way `gh auth login` and `tailscale up` wait for a login in the browser. It suits work done outside the terminal, like a macOS prompt or a System Settings toggle. `true` polls with the defaults, and an object changes them, the way `verify` takes `true` or a wait on `ensure`. It's `false` by default, so the check runs only when someone asks for it, which matters for a check that's slow, costs something, or logs, and the record holds one check per Enter, not one per interval.
- **Only a poll's `timeout` fails the step,** counted from the first check after the fix, or from the question when there's no fix. It's optional, unlike a wait's on `ensure`, because a step that asks has someone at the terminal, who can press Ctrl-D, and a timeout could fail the step while they're still working.
- **It has no `verify`,** because it always checks: the check is how it knows the person is done. So it asks again after Ctrl-D, Ctrl-C, or a missing terminal, because the next `apply` still finds the check differs.
- **It shares the rest with `ensure`:** `want` and its kinds, `check`, the comparison, the `FixDifference` its fix function gets, `needs`, the shell options, and opening its change right before its work, the fix, or the question when there's no fix. It returns `ChangeStepResult<"manual">`, so `after` and `needs` take it. What it can't do is fail at the first mismatch, or skip the check after the fix, which is what `ensure` is for.
- **A fix a person finishes stays one step,** like `fileHandlers`, where the fix sends the requests and the check matches only once you approve them. An `ensure` and a `manual` with the same check would show two drifts in `plan` for one change, and the `ensure` would need `verify: false`.
- **It stops asking once the work is done,** which an unconditional pause like Ansible's `pause` can't do. An unconditional pause also makes every `apply` stop again.

**A run with `prompt` asks each time it triggers,** and Enter means done:

- **It takes `command` or `prompt`, never both.** A command and then a person is two runs, the second following the first. When you skip the prompt, the next `apply` asks again without running the command again, because the first run is `resume` and still triggers the second.
- **It takes no shell options,** because it runs nothing on the host. It has no check, so it has no `poll`.
- **It keeps every run rule** (see [When an apply doesn't finish](./steps.md#when-an-apply-doesnt-finish)). Its own change opens right before it asks, so a run that follows it still triggers. It's listed on the open changes it follows only once you press Enter, so Ctrl-D, Ctrl-C, or a missing terminal leaves it unlisted, and the next `apply` asks again, as `ranFromOpenChanges`, until you confirm. `after: "always"` is an unconditional pause, for a script that really wants one.

**In the report,** asking isn't a status:

- **The status line stays as it is.** A `manual` that asks is a `change`, and a run that asks is `triggered`, with its status reason, so the line says what happens to the host, and drift stays as it is. A `manual` that's in sync is `unchanged`, and doesn't ask.
- **The prompt shows as a detail under the status line,** first among the step's details, and first under a failure, before its values. Its label, `asks you:`, is magenta, the one color no status has, so a step that needs you stands out from the yellow changes around it. The prompt follows it plain, because it's the script's words. In `plan`, a `manual` with a fix shows `may ask you:`, because it asks only if the fix isn't enough, and `plan` doesn't run the fix:

```
  ~ change: (manual) Grant Full Disk Access to Terminal
      asks you: In System Settings, open Privacy & Security, then Full Disk Access, and turn on Terminal.
  ~ change: (manual) File handlers
      may ask you: Approve the prompts macOS shows for each file handler.
  > triggered: (run) Log out and back in
      asks you: Log out and back in so the new shell takes effect.
```

- **`StepRecord.prompt` holds the prompt, and whether asking depends on the fix,** recorded where the step decides to ask, before it asks, so a failure or Ctrl-D keeps it. In `apply`, that's right before the question, so it never depends on the fix. In `plan`, it's where the step would ask: a `manual` that would change, and a run with `prompt` that would trigger. It depends on the fix for a `manual` that has one. So every step that might need you shows before `apply`, and in `apply` a `manual` whose fix was enough shows only its change.
- **A step that asks shows at the default level,** whatever its status. A `ranAlways` run otherwise shows only from `-v`, but one that stops for you is always news. Showing it doesn't make it drift.
- **The summary counts it among the changes, and beside them,** like `3 changes (1 asks you, 1 may ask you)`, so a step that needs you is clear without reading every line.
- **A step that asked is a change.** It returns `changed: true`, and `after` and `needs` treat it like a change. In `plan` it's drift, the same as the status it has.

**The terminal:**

- **It reuses the sudo prompt's pieces:** Ctrl-D to skip the host, Ctrl-C to cancel the run, and failing without a TTY.
- **Without a TTY, a step that would ask fails where it would ask,** with the prompt under the failure. Every step opens its change right before its work, whether that's a fix, a command, or a question, so a missing terminal fails after the change opens, like a fix or a command that fails. If someone does the work before the next `apply`, a `manual` is `resume` there, and the runs that follow it still trigger, which they wouldn't if it had failed before opening its change. A run with `prompt` triggers again anyway, because the open changes it follows don't list it, so it asks again before any run that follows it is reached. A host whose manual parts are already done passes those steps without asking, so a script with them still runs unattended. A wait for Enter needs no `timeout`, because a TTY means someone is there.
- **A host script can't prompt by itself,** because tsinfra owns the terminal once hosts run in parallel. Hosts run one at a time today, so a step prompts straight away, like the sudo prompt. Once they run in parallel, its prompt goes through the terminal lock in [Interactive commands](#interactive-commands), and the live progress area pauses while it's open.

**`fileHandlers` moves onto it** when it's built. Its fix only sends the requests, and `waitForHandlers`, `pendingExtensionsSchema`, and its timeout error go:

```ts
await h.manual("File handlers", {
  needs,
  want: extensionApps,
  check: async ({ read }) => {
    // ...unchanged
  },
  fix: async ({ exec }, { unmet }) => {
    await exec(OSASCRIPT, { env: { SCRIPT: toJxa(setHandlers, unmet) } })
  },
  prompt: "Approve the prompts macOS shows for each file handler.",
  poll: true,
})
```

**Today** an `ensure` whose fix fails with the instructions does the same job with a rerun, because every earlier step is already right (see [Recipes](./recipes.md#a-reboot)).

#### Implementation

Pieces 1 and 2 are done. Piece 1 moved a run's command into its options as `command`, because a run's options become a union of `command` and `prompt`. Piece 2 named each context for its scope, because the prompt adds to the CLI's and closes over the host's. Five pieces are left. Pieces 3 and 4 share `ensure`'s check with `manual`: piece 3 only moves the files, and piece 4 changes them, so its diff shows the changes on top of the moved files. `h.manual` comes next, because it builds the terminal, the prompt, and the report's pieces, and a run's `prompt` only adds its trigger's rules to them. `fileHandlers` moves last, onto the finished feature.

Piece 3, `refactor: move ensure's check into shared code`:

- `ensure`'s `want`, check, fix, their comparison, and the host check details move from `handlers/ensure/` to `handlers/shared/ensure/`, because `manual` is an ensure a person finishes and shares them. They stay peers, as they were: `want.ts`, `check.ts`, `fix.ts`, `comparison.ts` with `comparison/`, and `host-details.ts`, from `host-check-details.ts`. `handlers/ensure/` goes, and `ensure.ts` keeps its place.
- `AGENTS.md`'s vocabulary says ensure is also the family of steps whose `want`, `check`, and `fix` the script writes, which `manual` joins, so names in `shared/ensure/` like `EnsureComparison` cover both steps.
- Only files move, and imports follow them. No identifier, type, or behavior changes, so git shows each file as renamed.
- `AGENTS.md`'s rule that a step can build on another step's internals becomes that code a second step needs moves into `shared/`, because after the move, no step imports another's.
- No new tests. The tests change only their imports.

Piece 4, `refactor: share ensure's options and verify`:

- A new peer module, `shared/ensure/options.ts`, holds `CheckOptions<T>`, the `want` and `check` options, with their JSDoc, and `checkOptionsSchema`, and the narrow that refuses a command check for a record `want`. `EnsureOptions` becomes `extends NeedsOptions, EnvOptions, CheckOptions<T>`, then `fix` and `verify`, so its options keep their order. Its schema becomes `needsOptionsSchema.merge(checkOptionsSchema).merge({ fix, verify })`, the way `file` and `link` merge theirs, then calls the shared narrow and its own pipe. The narrow stays apart from `checkOptionsSchema`, because a schema with a narrow can't be merged. `manual` uses all of them in 5b.
- `converge`'s `verify` becomes `boolean | VerifyUntil`, where `VerifyUntil` is a function given `verifyOnce` that returns whether the check matched. `file`, `link`, and `dir` keep passing `true`. `ensure` passes `true` or `false` as given, and wraps a wait in a function that calls `waitUntil(verifyOnce, wait)`. `converge` still fails the step when the check didn't match, with the same message. So `manual` passes its asking as `verify` in 5b, and `converge` never learns about prompts.
- No behavior changes, so there are no new tests.

Piece 5, `feat(manual): ask a person to do a step's work`:

- **5a: the terminal.**
  - `core/terminal.ts` declares `Terminal`, what the CLI lends the session for a prompt: `canPrompt`, whether stdin and stderr are both terminals, and `borrow()`, which waits for the terminal, takes it, and resolves to the function that gives it back. Core declares the shape, because core can't import the CLI, and the CLI owns what a prompt has to move aside. It also holds `isInteractiveTerminal()`, which the CLI and `resolveHostSudo` both use, so the TTY rule lives in one place.
  - The terminal is the control machine's, so it goes on `CliContext`, one for the run, not one per host.
  - `borrow` is async, though it resolves at once while hosts run one at a time. It's where the [terminal lock](#interactive-commands) goes once they run in parallel, and callers won't change then. Only a caller that borrowed can give it back, which matters once there's a lock.
  - `cli/progress.ts` becomes one display for the run, from `createProgressDisplay(mode)`, with `showPreparing`, `showHost`, `clear`, `pause`, and `resume`, in place of the separate functions and the per-host stop. `pause` erases the line and holds the poll, and `resume` draws what the line would show now. `cli/terminal.ts` builds the run's `Terminal` from it: borrowing pauses the display, and giving it back resumes it. `cli/run.ts` builds both once, and its `clearProgress` before `finishHosts` becomes the display's `clear`.
  - No step reads `Terminal`. Only `callStep` does, to build each step's prompt in 5c.
  - The test helpers in `core/__tests__/session.ts` pass a terminal with `canPrompt: false`, and so does `report-preview.ts` for now. `bun test` run from a terminal has a TTY on stdin, and an in-process test must never stop at a prompt. Prompts are tested through the CLI, in a real terminal from `answerPrompts` (`__tests__/terminal.ts`), like the sudo prompt.
  - No behavior changes, so there are no new tests. The CLI's progress tests pass unchanged. `pause` first runs in 5c, whose tests check that the progress line is erased before a prompt and drawn again after.
- **5b: the kind and the record.**
  - `manual` goes in `STEP_GROUPS` as a converge change step, named by its name. `ConvergeStepKind`, the change step kinds, and the kinds `after` and `needs` take follow from it, and every report table keyed by kind fails to compile until it has an entry.
  - `handlers/manual.ts` holds `ManualOptions`, which extends `CheckOptions` with an optional `fix`, `prompt`, and `poll`, with its schema and its handler. `prompt` is a non-empty string. `poll` is a boolean, `false` by default, or `PollOptions`, which `options/wait.ts` declares beside `WaitOptions`, with the same `interval` default and an optional `timeout`.
  - `Host` gets `manual`, with the same two signatures as `ensure`, a set `want` first.
  - `converge`'s `fix` becomes optional, because a step a person finishes may have none. A step with no fix runs no fix phase, so its record has no fix. `converge` opens its change right before the fix, or right before `verify` when there's no fix. Its failure when the check didn't match names the fix only when there's one.
  - `manual`'s asking lives in `handlers/manual/ask.ts`, and `manual` passes it as `verify`. In this sub-piece, it records the prompt where the step decides to ask, then checks the way `verify: true` or a wait does. The prompt comes in 5c. Where it decides: in `plan`, the handler records it when `converge` returns `changed`, as depending on the fix when the step has one. In `apply`, the asking records it at once for a step with no fix, and at the first check after the fix that differs for a step with one.
  - `StepRecord.prompt` holds the prompt, masked, and whether asking depends on the fix (`dependsOnFix`). It stays unset until the step decides to ask. `StepRecorder.recordPrompt` records it. It's on every step's recorder, not only a converge step's, because a run records it too.
  - Tests in `manual.test.ts`: `plan` records the prompt for a step that would change, as depending on the fix with a fix and not without one, and records none for a step in sync. A step whose fix makes the check match ends `changed` without recording it. A secret from the step's `secretEnv` in the prompt is recorded masked. Validation tests for a missing or empty `prompt`, a `prompt` that isn't a string, a bad `poll`, and a command check for a record `want`. TSTyche tests in `manual.tst.ts`: `prompt` is required, `fix` is optional, and `verify` isn't an option.
- **5c: the prompt.**
  - `StepContext` gets `promptUser`, which `callStep` builds for each step, the way it builds the step's tools, from `call-step/prompt-user.ts`. It closes over `ctx.cli.terminal`, the host's name, and the step's name and kind, so no step reads the terminal. A step calls it where it asks, after its change opens and right after recording the prompt, with the prompt and what Enter does. It fails with "can't ask a person, because stdin or stderr isn't a terminal" when `canPrompt` is false, so a step that can't ask fails like a fix or a command that fails.
  - `promptUser` borrows the terminal, and prints the keyboard shortcuts (`Enter to check now · Ctrl-D to skip this host · Ctrl-C to cancel the entire run`), the host's and the step's names, and the prompt. It closes the key reader and gives the terminal back when the wait ends, however it ends.
  - The sudo prompt's shared pieces move into `core/terminal/`, because preparation and the session both use them: `read-hidden-line.ts`, and in `terminal/prompt.ts` the prompt's elements (`keyboardShortcutsElement`, `promptNameElement`, `promptWarningElement`), the skip and cancel shortcuts, and `warnSkippingHost`. `promptForSudoPassword` stays in preparation, and keeps the CLI's `clear` before `finishHosts` in place of borrowing, because moving it onto `Terminal` changes nothing anyone sees. It moves with the terminal lock.
  - `terminal/read-keys.ts` reads keys without echoing them, for a prompt that waits on Enter. `openKeyReader()` returns `nextKey()`, which resolves to `"enter"`, or `"skip"` for Ctrl-D, and `close()`. Ctrl-C closes it and raises `SIGINT` again, like `readHiddenLine`. Other keys are ignored. A call while one is pending returns the same promise, so a poll can race it with its sleep. It keeps one Enter pressed while nothing waits, so an Enter during a check runs another check right after.
  - `manual`'s asking asks where 5b records the prompt. Without `poll`, each Enter runs a check after the fix, and a mismatch prints that the check still differs and waits again. It never times out.
  - With `poll`, it polls through `waitUntil`, with its `timeout`, when it has one, counted from the first check after the fix, or from the question when there's no fix, and an Enter runs a check at once. `waitUntil` takes an optional `timeout`, and without one it never gives up on its own. `waitUntil` takes what to wait on between attempts in place of its own `sleep`: an `ensure`'s wait passes the interval, and a `manual`'s passes the interval or the next Enter, whichever comes first. A later `waitFor` passes the interval too.
  - Ctrl-D fails the step with "skipped at the prompt" and skips the rest of the host. The step's change stays open, so the next `apply` checks it again, and the follow-ups still trigger.
  - Tests in `manual.test.ts`, without a terminal: a step with no fix fails with the prompt recorded and its change open, and the next `apply` is `resume` once its check matches. One whose fix doesn't take fails after the fix, with the prompt recorded and its change open, and the next `apply` runs the fix and fails the same way.
  - Tests in `handlers/__tests__/manual-prompt.test.ts`, with fixture hosts run through the CLI in a terminal, like `sudo-prompt.test.ts`. Their checks count their calls in a temp file. The progress line is erased before the prompt and drawn again after. Two Enters for a check that matches on its third call end `changed`, with three verify attempts and one "still differs". A step with no fix asks right after the check. A fix that takes never prompts. A poll whose check matches on a later attempt moves on with no key. A poll with a long `interval` moves on at Enter. A poll with a `timeout` fails when it's up, and one without keeps going past where it would have. Ctrl-D fails the host and leaves the change open. Ctrl-C ends the run.
- **5d: the report.**
  - A `prompt` detail holds the prompt and whether it depends on the fix, from 0, first under the step, and first under a failure, before its values. Its label is `asks you:`, or `may ask you:` when it depends on the fix, in `stylePrompt` (magenta), beside `STATUS_COLORS` in `styles.ts`. The prompt follows it in `stylePlain`, because it's the script's words, each line indented. The status line doesn't change.
  - `getEntryLevel` shows a step with a prompt from 0, whatever its status, so a `ranAlways` run that would ask in `plan` shows too.
  - The summary counts a step with a prompt among the changes and beside them, like `3 changes (1 asks you, 1 may ask you)`, with the parenthesis in the prompt color. `may ask you` shows only in `plan`.
  - Tests in `report.test.ts`: a step that asked in `apply` shows `asks you:` and the prompt at 0. In `plan`, a `manual` with no fix shows `asks you:`, and one with a fix shows `may ask you:`. In `apply`, a `manual` whose fix was enough shows no prompt. A step that failed without a terminal shows it under its error. The summary counts them. `report-preview.ts`'s `sudoPrompt` pass becomes `prompts`, with a `manual` that asks. The `apply` pass gets one that fails without a terminal.
- **5e: docs.**
  - `steps.md` takes a `manual` section: the table above, the `manual` rules, and the terminal rules, and the table for choosing a step gets its row. The Waiting paragraph's bullet on prompts points at it, not here. In When an apply doesn't finish, a change opens before a `manual`'s question when it has no fix, the same as before a fix.
  - `cli.md` takes the prompt detail, its two labels, its level, and the summary count.
  - `recipes.md`'s reboot recipe uses `manual` for the login, in place of a fix that only fails with the instructions.
  - `README.md`, the top-level `README.md`, and `src/index.ts` list the new step, and `ManualOptions` is exported.
  - This section keeps only what's left: a run's `prompt`, and `fileHandlers`. [Interactive commands](#interactive-commands) says its lock grows from `Terminal`.
  - `AGENTS.md` gets `manual` and the prompt in the vocabulary, and `Terminal` in the architecture: core prompts only through the terminal the CLI lends it.

Piece 6, `feat(run): ask a person after a change`:

- **6a: the run asks.**
  - `RunOptions` becomes a union of a command run, which keeps `EnvOptions`, and a prompt run, which takes only `after` and `prompt`. The schema refuses both and neither, with TSTyche tests in a new `run.tst.ts`.
  - In `plan`, a triggered prompt run records its prompt. In `apply`, it opens its change, records the prompt, and calls `promptUser`, where Enter means done, so one that can't prompt fails after its change opens, like a command run whose command fails. The prompt reads `Enter when it's done`. `recordFollowUp` runs only after Enter, so Ctrl-D leaves the run unlisted on the open changes it follows, and the next `apply` asks again as `ranFromOpenChanges`.
  - Tests in `run.test.ts` and `open-changes.test.ts`, without a terminal: `plan` records the prompt for a triggered run, and not for one that isn't. `apply` fails with its own change open, and the next `apply` triggers it again and asks again, because the open changes it follows don't list it. A prompt run that follows a command run asks again without the command running again. In `manual-prompt.test.ts`: Enter lists the run on the open changes it follows. Ctrl-D leaves it unlisted, and the next `apply` asks again.
- **6b: docs.** `steps.md`'s run section takes `prompt` and the run rules above, and When an apply doesn't finish says a change opens before a run's question, the same as before its command. `report-preview.ts`'s `prompts` pass gets a prompt run. This section keeps only `fileHandlers`.

Piece 7, `feat(integrations): move fileHandlers onto manual steps`:

- **7a: `fileHandlers` asks.**
  - It becomes a `manual`: its fix only sends the requests, with the `prompt` and `poll: true` in the example above. `waitForHandlers`, `pendingExtensionsSchema`, `APPROVAL_TIMEOUT_MINUTES`, and the timeout error go, because someone at the terminal ends the wait with Ctrl-D. The extensions still pending show as the last check's unmet values, in place of the error's list.
  - Ctrl-D now ends the wait, for a prompt you declined, which today waits the full 5 minutes.
  - Its tests only read and `plan`, so they gain a `plan` test that records the prompt.
  - `integrations.md`'s bullet on macOS's prompts says the step shows the prompt, checks every 2 seconds, and moves on at Enter.
  - This section leaves the roadmap. The links left to `#manual-steps`, like this roadmap's Interactive commands and prompt step, and `steps.md`'s Waiting bullet, point at `steps.md`. The TOC is regenerated.

### More integrations

Each ships as its own export path, one at a time, in this order (see [Integrations](./integrations.md)):

1. **`macos/defaults`,** for macOS `defaults` keys (see [macOS defaults](#macos-defaults)). It comes with a generator that reads the IDs of macOS's keyboard shortcuts from the Mac it runs on, and a bask task that runs it. It merges the shortcut keys into the other keys with Remeda's `mergeDeep`, which must replace an array whole rather than merge it item by item.
2. **`macos/power`,** for macOS power settings.
3. **`brew`,** for Homebrew packages (see [Homebrew](#homebrew)). It removes packages the script doesn't list by default.
4. **`bun`,** for Bun global packages. It removes packages the script doesn't list by default, like `brew`.
5. **`macos/dock`,** for the apps in the Dock.
6. **`macos/wallpaper`,** for the desktop picture.
7. **`git`,** for a repo's git config.
8. **`hostname`,** for the host's name.
9. **`ssh`,** for SSH keys.

## Planned

Decided, and wanted eventually, with no place in the order yet.

### Running hosts in parallel

Hosts run one at a time today. `--parallel <n>` runs up to `n` at once (default 8), with each host's output held until it finishes, and the live progress area under the finished blocks. Steps within a host still run one at a time, in order.

### Live progress

While hosts run, the output shows what tsinfra is doing, and each host's progress turns into its report when it finishes:

- **A live line per running host,** with a spinner and the step it is on. The current step comes from the host's record, because a step's record is pushed when the step starts.
- **A permanent block per finished host.** When a host finishes, its live line goes away and its block prints above the live area, where it stays. The block is the same text `renderHostBlock` produces, so the live view and the report never disagree.
- **The summary** prints once every host has finished.

This uses [Ink](https://github.com/vadimdemedes/ink). Its `<Static>` component is this pattern exactly: what it renders prints once and stays, while the rest of the output redraws below it. Ink also captures `console.log` from a host script and prints it above the live area, so a script's own output can't garble the live lines. When stdout is not a terminal, Ink prints the `<Static>` items and skips the live area, so CI and pipes get only the blocks and the summary. That was checked under Bun with Ink 8.

[listr2](https://github.com/listr2/listr2) was the alternative. It is a task list with spinners and a concurrency limit, and it is much smaller than Ink. It does not fit this design:

- **It controls the layout.** Finished tasks stay in their place in the list, with its own symbols and indentation. A block with diffs could only go in a task's output, formatted by its renderer.
- **It keeps list order, not finish order.** A host that finishes early would not print before the ones above it.
- **Its non-terminal output is its own.** Its fallback renderers print lines like task started and completed, not the report.
- **It does not capture a script's `console.log`,** which would write into the middle of its live lines.

Live progress comes with `--parallel`, because that is when hosts run at once, so progress matters. Until then the blocks print directly as each host finishes, and a [progress line](./cli.md#how-the-report-is-built) on stderr says which host is running. The live area replaces it. These details are still open:

- **What tells Ink to redraw.** A spinner redraws on a timer anyway, so the live lines could read the records on each tick. The other option is a callback from the session recorder when a step starts or finishes.
- **How much a live line shows.** It could be only the step's name, or also the command running inside it.
- **Long lines.** A failure's error can be wider than the terminal. The terminal wraps it, but the wrapped part loses its indent. `Bun.wrapAnsi` could wrap it to the terminal's width and keep the indent, but then the output depends on where it runs. Decide once real error output shows whether it's needed.
- **Testing.** `ink-testing-library` renders a component to text frames. The formatting functions keep their own tests either way, because they are plain functions.

### Reboot

A host running Incus needs it after a kernel change. Until then, it reboots by hand, or with the [reboot recipe](./recipes.md#a-reboot).

```ts
type RebootOptions = {
  after: ChangeStepResult<"file" | "link" | "dir" | "ensure" | "run" | "reboot">[] | "always" // the same as a run's
  timeout?: number // milliseconds to go down and come back, default 10 minutes
}
```

```ts
const kernel = await h.ensure("Install the HWE kernel", { ... })
await h.reboot({ after: [kernel] })
```

`h.reboot(options)` reboots the host, waits for it to come back, and carries on with the script. Running `reboot` with `exec` would drop the connection, so the command would look failed, and nothing would wait for the host. A reboot is a follow-up to a change, not state a check can read, so it works like a [`run`](./steps.md#run):

- **`after` decides when.** It reboots when a step it follows changed, or on every pass with `"always"`. In `plan` it never reboots, and shows as a `>` line, so later steps are checked against the host as it is, like any step after a change.
- **How it works.** It reads the boot id (`/proc/sys/kernel/random/boot_id` on Linux, `sysctl -n kern.boottime` on macOS), starts `sudo reboot` in the background so the command returns cleanly, drops the ControlMaster socket, and polls until the host answers. Then it reads the boot id again. An unchanged boot id fails the step with `the host didn't reboot`, so a host that never went down doesn't count, the same check Ansible's `reboot` makes.
- **One `timeout`** covers going down and coming back. Ansible splits it in two, which mostly helps it word its errors.
- **It escalates like any command,** through the `sudo` function, so the host declares `sudo` on `host()` (see [Transport](./transport.md#sudo)).
- **`@local` refuses it,** with `can't reboot @local, because it's the machine tsinfra runs on`.
- **It's a top-level step.** A fix that installs a kernel doesn't reboot by itself, and the script follows that step with `h.reboot`.
- **It follows the same [open change](./steps.md#when-an-apply-doesnt-finish) rules as a run.** It opens its change before it reboots, records itself on the open changes it follows, and triggers from one that doesn't list it, as `ranFromOpenChanges`. One that didn't trigger, but whose change is still open, is `resume`.
- **It follows the same [`"always"`](./steps.md#run) rules as a run.** A reboot with `after: "always"`, or one that follows only `ranAlways` steps, is `ranAlways`, and `plan` shows it only from `-v`.
- **It returns a `ChangeStepResult<"reboot">`,** so a run can follow it. `"reboot"` joins `ChangeStepKind`, and a run's `after`. Like a run's, it can't be needed, because nothing about the host's state says a reboot happened.

### Tasks

A host can have named tasks besides its main function, for work you run on demand, like updates. Configuring a host and updating it use the same steps, but an update shouldn't happen every time the configuration changes:

```ts
const update = task("update", async (h) => {
  await h.ensure("Upgrade packages", {
    want: [],
    check: "sudo apt-get update && apt list --upgradable | tail -n +2",
    fix: "sudo DEBIAN_FRONTEND=noninteractive apt-get upgrade -y",
  })
})

export default host({ name: "sonarr", target: "sonarr.lan", sudo: true, tasks: [update] }, configure)
```

```sh
tsinfra plan sonarr                # the main function
tsinfra plan sonarr --task update  # only the update task
tsinfra plan --task update         # every host that has an update task, and no others
```

- **A task is an ordinary host function,** with the same `h`, steps, `plan`, `apply`, session, and sudo prompt. With `want: []`, `plan --task update` lists what would upgrade on every host.
- **`task(name, fn)` mirrors `host(config, fn)`,** and `host()` registers its tasks explicitly with `tasks`, so a task only belongs to the hosts that list it. A task exported from a shared module doesn't register itself anywhere.
- **Define a task above the `host()` call,** because `host()` reads `tasks` straight away, and a `const` can't be read before its line.
- **Task names are unique within a host.**
- **It isn't tags.** Tags pick steps inside one script. A task is a separate function, so each one still reads top to bottom.

### Diagnostic logs

Logs are separate from the report. They are for working out what tsinfra itself did, like which SSH command it ran, how long a connection took, or why it failed. They use [LogTape](https://logtape.org) and go to stderr, so stdout stays the report.

- **LogTape** has no dependencies and supports Bun. It stays silent until the application configures it, which matters because host scripts import tsinfra as a library. It ships a JSON Lines formatter, and `@logtape/pretty` for readable terminal output.
- **`@optique/logtape`** adds the logging options to the existing Optique parser: `--log-level` and `--log-output`. It can also add a `-v`/`-vv` form, which tsinfra leaves out, because `-v` already sets how much the report shows (see [CLI](./cli.md#output)).

LogTape is its own feature, added on its own.

### The `shell` host option

Decided on 2026-11-11, and skipped from the SSH pieces because nothing needs it yet. It's for a tool whose PATH only a login shell loads (see [Login shells](./transport.md#login-shells)).

```ts
export default host({ name: "caddy", target: "caddy.lan", shell: ["bash", "-l", "-s"] }, async (h) => { ... })
```

The host option `shell` replaces the whole command that starts the host's shell, as an array of words. The default is `["sh", "-s"]`. The control machine's own commands, like `ssh -G`, keep `sh -s`.

- **The option is the whole command, `-s` included.** tsinfra adds no flag to it, because it can't know how another shell reads its script. The one requirement is that the shell reads its script from stdin.
- **Each word reaches the shell as written.** Locally, tsinfra runs the array as the process's arguments. Over SSH, ssh joins its arguments into one string, and the user's login shell parses it, so tsinfra quotes each word with `quoteShellArg` first. A single string would mean two things. Split locally, `bash -c 'x'` gives bash the quotes as part of its script. Over SSH, the login shell removes them.
- **`sudo: true` runs the same shell,** as `sudo <shell> <<'<delimiter>'`, with each word quoted. Under sudo, `-l` loads root's profile, not the user's, because sudo sets `HOME` to root's.
- **tsinfra checks nothing about the shell.** Picking one that works is the user's job. The commands tsinfra writes, like the `{ ... } </dev/null` wrapper, the `sudo` function, and `file`'s scripts, are POSIX sh. So the shell must be POSIX compatible, and fish is not. A shell that can't run them fails preparation's first command.
- **Its tests:** a local `env` word that sets a variable the script reads, and over SSH a `sh -l` that sees an export from the SSH user's `.profile`.

A login shell has two pitfalls, which the user docs should warn about:

- **Anything the profile prints lands in every command's stdout.** That breaks preparation's home directory read and `file`'s details, so a profile that prints can't be used.
- **`bash -l` may not load PATH set in `.bashrc`.** A login bash reads `.profile`, which on Debian sources `.bashrc`. Debian's `.bashrc` stops early in a non-interactive shell, so a PATH line at its end never runs. Move the line into `.profile`. Adding `-i` loads `.bashrc`, but an interactive bash reading a pipe writes prompts and job-control warnings to stderr, which lands on the record.

A `path` option may fit that case better (see [Maybe later](#maybe-later)).

### Ordering between hosts

A tentative design, to build after `--parallel` and most of the rest of this section. Until then, an Incus host and its containers run as separate commands.

One host can rely on another. An Incus host has to create a container before the container's own script can run, and a database host may need to be up before an app host. A host declares this with `needs`, which takes the host scripts it imports:

```ts
import incus from "./incus.ts"

export default host({ name: "sonarr", target: "sonarr.lan", needs: [incus] }, configure)
```

- **It's named `needs`, not `after`.** On a `run`, `after` means "only if those changed", but `sonarr` runs whether or not Incus changed. A step's [`needs`](./needs.md) already means "depends on this, and waits in `plan`".
- **It takes imports, not names,** because a step's `needs` takes values too, and an editor catches typos and follows renames. An import cycle fails when the scripts load, with a confusing error.
- **Hosts run after what they need.** Each host starts once the hosts it needs have finished, which also works with `--parallel`.
- **Preparing has to change.** Today every host is prepared before any script runs, and a container that doesn't exist yet would fail there. A host with `needs` that can't be prepared gets one more try after the hosts it needs finish, and only then fails. A sudo prompt for that host moves to that point too.
- **A new container may not be ready straight away,** so the Incus script should wait for it as its last step.
- **In `plan`, a host that can't be prepared shows as waiting** when a host it needs has changes, like `? needs 'incus'`.
- **A host whose needed host failed is skipped,** and the run exits 1.
- **Picking hosts doesn't add any.** `tsinfra apply sonarr` runs only `sonarr`, because you named it. Order only applies among the hosts being run.

Still undecided: whether a host that can be prepared plans normally while a host it needs has changes. The leaning is yes, because otherwise every container's plan disappears whenever Incus has any change. The stricter rule matches a step's `needs`, and waits whenever a needed host has changes.

Other approaches, and why they lost:

- **Order of the command line,** like `tsinfra apply incus sonarr --parallel 1`. It needs no new concept, but you'd have to remember it every time, and a plain `tsinfra apply` would have no order.
- **Stages or numbered folders.** The whole order is in one place, but a stage also waits on hosts it doesn't depend on.
- **The Incus host declaring its containers.** Adding a container would mean editing the Incus file.
- **Batches and serial runs,** like Ansible's `serial` and `order` and Salt's batch mode. These are for rolling a change through a fleet, which isn't the problem tsinfra solves.
- **An orchestration layer,** like Salt's orchestrate runner, which runs states on one group of hosts, then another. That's a second language for the order of hosts.

### Interactive commands

A tentative design. Some commands need a person at the keyboard, like an installer that asks questions, or a `sudo` that askpass can't reach (see [Transport](./transport.md#sudo)). Commands normally run with their script on stdin and their output captured, so nothing can answer a prompt.

**A command says it's interactive, and tsinfra never tries to detect a prompt.** Nothing tells a terminal that a program is waiting for input. The program just reads its stdin. The only signals are guesses:

- **Output that stops partway through a line,** which is how `expect` works. Progress bars, slow downloads, and spinners that redraw with `\r` look the same.
- **A PTY with echo turned off,** which is what a password prompt does. It only works locally, because over `ssh -tt` the PTY is on the host, and tsinfra can't see its settings.
- **A process blocked reading its terminal,** which only the OS knows (`/proc/<pid>/wchan` on Linux), and only for a local process.

A wrong guess either hangs the run or sends what you typed to the wrong place, so a guess is never good enough.

**An interactive command borrows the terminal.** It's one command, and you answer whatever it asks, as many times as it asks:

- **What takes it.** A `run`'s or a `fix`'s command takes `interactive: true` as a step option. In a function, `exec` takes it as a tool option, so only the command that asks borrows the terminal. `read` and `inspect` don't take it, because they run in `plan`, which never stops for input. It can't go with `input`, because stdin is the person.
- **A terminal lock in the CLI.** A host waits for the lock before its interactive command starts, and releases it when the command exits. Hosts waiting for it queue in the order they asked. With hosts one at a time, nothing ever waits. With `--parallel`, other hosts keep running until they reach an interactive command of their own, then wait their turn. The sudo password prompts in preparation, and the prompt of a step with [`manual`](#manual-steps), go through the same lock.
- **What you see.** The live area pauses, and a header names the host and the step, like `host 'macbook' · Upgrade casks`. The command's output goes straight to the terminal. When it exits, the live area comes back, along with any host blocks that finished while the terminal was borrowed. Ink has no built-in pause, so how the live area steps aside is decided with [Live progress](#live-progress).
- **The command gets a real terminal.** That's a PTY locally (`Bun.spawn`'s `terminal` option), and `ssh -tt` remotely. A PTY merges stdout and stderr, and would echo a script sent on stdin, so the script travels the normal way to a temp file on the host first, and the terminal runs `sh <file>`. The login shell still only parses a fixed command, so the content needs no quoting for it. `BatchMode` stays, because it covers ssh's own prompts, not the command's.
- **The record holds no output.** tsinfra doesn't see what goes to the terminal, so the step's record has the command, that it ran interactively, and the exit code. A PTY could copy the output into the record, but it arrives with stdout and stderr merged and full of escape codes, so that waits until it's needed.
- **Ctrl-C goes to the command,** not the run, while the command has the terminal.
- **No terminal, no interactive command.** When stdin or stderr isn't a TTY, an interactive command fails its step without running, the same way a host that needs a sudo password prompt fails in preparation.
- **`plan` marks a step with `interactive: true`** that would change, so the need for a terminal shows before `apply`. An interactive `exec` inside a function only shows when it runs, because `plan` never runs a fix.

**Answers a script gives itself** could come later, as an `answers: [{ match, send }]` option, for a prompt you'd rather automate than answer by hand. It would detect prompts the `expect` way, so it fits only a prompt whose text is known and that waits with nothing else printing.

Other approaches, and why they lost:

- **A PTY that relays each prompt.** tsinfra would run every command under a PTY, spot each prompt, and queue it as a question to answer. Spotting the prompt is the guessing problem above.
- **Handing a local command the terminal itself** (`stdio: "inherit"`). Ctrl-C would reach tsinfra too, because the terminal sends it to every process in the foreground group. With a PTY, tsinfra passes the keypress on to the command instead.

### Waiting inside a fix

A fix may need to wait between its own commands. `launchctl bootout` returns before the job is gone, so a fix that reloads a job waits before its `bootstrap`. A [`verify` wait](./steps.md#fix) runs only after the whole fix, so it can't reach that. Today the fix loops itself (see [Recipes](./recipes.md#waiting-for-a-change-to-take-effect)).

A `waitFor` change tool would poll a function until it returns `true` or the time is up, like `await waitFor(async () => (await readJobState(inspect)) === "not loaded", { timeout: 30_000 })`.

- **It takes the same [`WaitOptions`](./steps.md#fix) as a `verify` wait,** and runs the same loop, `waitUntil` in `handlers/shared/wait.ts`.
- **It's a change tool only,** because a check runs in `plan` too, and a wait there slows every `plan`.
- **Open:** whether it throws when time runs out or returns `false`, so the check after the fix fails the step with what it found, the way the recipe stops waiting without throwing. Whether its polls are recorded as checks the report collapses, like a `verify` wait's.
- **[Retries on a fix](#maybe-later) is a different case,** a fix that fails now and then.

### Update warnings

Each copy of tsinfra warns when a newer version is out. The global launcher (see [Runtime](./README.md#runtime)) checks its own version, and the project's copy checks its own. Neither knows about the other, so a run can show both warnings, one, or neither.

- **Neither copy updates anything.** A global install could come from any package manager, so tsinfra doesn't guess how to update it, and changing a global install for someone oversteps.
- **The check never slows a run.** The newest version is fetched from the npm registry at most once a day and cached on the machine running tsinfra, at `~/.tsinfra/latest-version.json`. A warning comes from the cache. A fetch still running when the run ends shows its result on a later run.
- **The two copies share the cache.** It holds only the newest version and when it was checked, and each copy compares its own version to it. Its format is a contract that never changes, like `tsinfra/cli`, because an old global copy reads what a newer project copy wrote.
- **A cache a copy can't read says to update both copies,** the same as a project copy whose CLI can't be found. The copy can't tell a format change from a corrupt file, so the message covers the one cause updating fixes.
- **The launcher warns before it hands off.** The project's copy may exit the process itself, so the launcher has no later point to print from. It reads the cache and never waits for a fetch.
- **Each warning names its own copy.** The project's says how to update with the package manager its lockfile shows (`bun.lock`, `package-lock.json`, `pnpm-lock.yaml`). The global's says to update it the way it was installed, with a `bun add --global` example.
- **The warnings stay out of the way.** They go to stderr, after the report for the project's copy, and never change the exit code. They're skipped when stderr isn't a TTY, in CI, or when an opt-out environment variable is set.

## Follow-ups

Fixes and finishing work for what's already built.

- **Stop remote commands on Ctrl-C.** Without a terminal, Ctrl-C ends the local `ssh`, but the command on the host keeps running. nixos-rebuild runs a remote `pkill -SIGINT` when it's interrupted. tsinfra needs the same, with the process to stop known, and the run's connections still closed.
- **Fail a tool saved for later.** A script can keep the `read` or `exec` a step function was given and call it after that step finished. At the top level its command goes unrecorded, and during a later step it is recorded under the wrong step. `callStep` already builds a fresh set of tools for each step. What's left is to bind them to the step's record, and fail the host through `callOrFail` when that step is no longer the running one. Do not throw in `recordCommands`, because only the script boundary throws, and a throw there would skip recording the failure in `callOrFail`.
- **Keep forced color out of commands.** `runProcess` starts the local shell with tsinfra's whole environment, so a `FORCE_COLOR` or `CLICOLOR_FORCE` that a task runner sets reaches every command on `@local`. A command then colors output a check parses, like `bun pm ls -g`, whose names stop matching the wanted ones and show as both missing and extra. Remove both variables from the environment `runProcess` passes, and leave `NO_COLOR`, because it only turns color off. The report keeps its own color, because it reads `process.env` in tsinfra's process. SSH hosts don't get them, because ssh only forwards the names in `SendEnv`.
- **Run the Docker tests in CI.** Only `bask test --all` runs the Docker tests, never `bask lint`, because they need Docker and download images and packages, so nothing runs them automatically yet.
- **Share `readInfoPlist` once a second integration needs it.** It lives in `macos/file-handlers` today, because only `fileHandlers` uses an app's `Info.plist`. Move it to a shared export path, like `tsinfra/integrations/utils`, when another integration reads one.
- **Check SELinux labels on a VM.** `file`'s `chcon` and `restorecon` are untested on real labels, because containers run with SELinux off.
- **The user docs.** These docs will be published as a documentation site built with [Starlight](https://starlight.astro.build). When it gets written, start from [Recipes](./recipes.md), and add the comparison with other config tools from the [design notes](./README.md#compared-with-other-tools), led by tsinfra's strengths. Warn about a login shell's pitfalls once [the `shell` option](#the-shell-host-option) exists.
  - **The AI features come from `starlight-llm-actions`:** a copy-as-Markdown and open-in-ChatGPT/Claude menu, a `.md` copy of each page, `llms.txt`, and a `rel="alternate"` link to the Markdown. Serving Markdown at a page's own URL when an agent sends `Accept: text/markdown` is a rewrite rule on the host, because a static site can't see headers.
  - **Each page needs a `title` in its frontmatter,** because Starlight doesn't read the H1. Links like `./steps.md#commands` need rewriting to routes, because Starlight doesn't resolve `.md` links. `starlight-links-validator` checks links and anchors across pages.

## Open questions

What still needs an answer. Most are best settled by porting real hosts first.

### Integrations worth shipping

An integration is a set of functions that take `h` and call steps to set up one specific program, service, or piece of config, like apt packages or systemd units. The candidates are in [Integration ideas](#integration-ideas), and the ones that ship are in [Integrations](./integrations.md).

An integration configures the host itself: its packages, services, files, users, and settings. It doesn't manage objects inside an app, like a database's users, or resources behind an API, like DNS records, because those belong to the app's own tooling or to tools like Terraform. And no integration installs and runs one app for you, like a Postgres or Tailscale module. A script does that with the general integrations.

### Dependencies between integrations

An integration's steps can depend on something an earlier step sets up, like `fileHandlers` needing the step that installs the apps, but a script can only say so when the integration takes `needs`. One that doesn't, whether tsinfra ships it or a script writes it, leaves the script to put it in the right order, which is the problem `needs` and `after` exist to solve (see [Needs](./needs.md)). Nothing is decided, and it may not be worth doing.

- **For:** a factory like `createIntegration(fn)` that takes the function that gets `h`, and gives every integration the options any integration might want, like `needs`, so none can leave them out.
- **Against:** taking `needs` as an option, the way `fileHandlers` does, may be enough, and it needs no new concept.

### Following symlinks in `file`

`file` refuses a path that is a symlink, so it never replaces a link with a regular file, or writes somewhere the script didn't name (see [Steps](./steps.md#file)). Making a link is [`link`](./steps.md#link)'s job. This question is only whether `file` should follow an existing link and write to its target instead. The tools split on this. Chef writes through the link to its target, and Ansible makes it an option. Following links would mean the file details script resolves the real path first and reports it, and the write goes there. Decide when a port needs to manage a file that is reached through a symlink.

### Files over 10 MB

`file` sends content in a base64 heredoc inside the write script, which the shell holds in memory before it runs, and base64 adds a third. `input` travels the same way. That is fine for config files, so content or input over 10 MB is refused (see [Steps](./steps.md#file)). A larger input, like an image for `docker load`, waits on this too. A `Blob` from `Bun.file` already offers `stream()`, so a streaming path could read the local file in chunks too. Every agentless tool uses SFTP or scp instead, which streams. A streaming path for large files would upload with `scp` to a temp file in the destination's directory as the SSH user, which works without `sudo`. With `sudo`, it needs a user-writable place and a root `mv`, the two-hop step the heredoc avoids. Add it when a port needs a large file.

A streaming path would also be faster on a host whose `sh` is bash, which reads the script one byte at a time, so 10 MB of content takes it about 2.5 seconds (see [Transport](./transport.md#file-writes)).

### `fsync` before the rename

The write doesn't `fsync` the temp file before the rename (see [Transport](./transport.md#file-writes)). After a crash at the wrong moment, the file could be in place but empty. Puppet and Salt `fsync`, and Ansible and Chef don't. `sync "$tmp"` would add it, but busybox ignores the argument and flushes everything. Add it if a host turns out to lose power or crash often enough to matter.

### Backups of replaced files

Chef, Puppet, Ansible, and Salt can each keep a copy of the file they replace. tsinfra doesn't, because the script in version control is the record of what a file should be, and `plan` shows the diff before anything changes. Revisit if a port manages files that something else on the host also edits.

### Steps side by side within a host

Steps on one host run one at a time, and a step that starts while another is running fails the host (see [Steps](./steps.md#commands)). That is how the session knows which step a command belongs to, with one variable for the current step. Running steps side by side is not worth supporting yet:

- **Order usually matters.** You install before you configure, and the plan reads the same way on every run.
- **The slow steps tend to collide.** Two `apt-get install` steps fight over the dpkg lock.
- **Most of the waiting is across hosts,** which `--parallel` will cover.

Commands inside one step can already run at once, with `Promise.all` over `exec` in a fix. If a host ever needs steps side by side, `AsyncLocalStorage` from `node:async_hooks` can track the current step for each async chain instead of one variable for the host.

## Ideas

Features other tools have that could fit tsinfra, from a survey of pyinfra, Ansible, Salt, Chef, Puppet and Bolt, cdist, Rex, Nix with home-manager and nix-darwin, mgmt, chezmoi, dotbot, yadm, Comtrya, Fabric, Pulumi, and Terraform with OpenTofu, in November 2026. None is decided.

### Integration ideas

Integrations that might ship (see [Integrations worth shipping](#integrations-worth-shipping) for what one is). Each is weighed on its own, and none is decided. One that ships follows the rule, scope, and packaging in [Integrations worth shipping](#integrations-worth-shipping). An idea with notes so far links to them in [Integration notes](#integration-notes). "Maybe" marks the ones less likely to be worth it. Other tools' catalogs suggested most of these (pyinfra's operations, Ansible's modules, Salt's states, Chef's resources, cdist's types, nix-darwin, and home-manager).

**Packages**

- apt packages
- apt repos and keys, as a deb822 `.sources` file with its keyring
- [Homebrew](#homebrew), a Brewfile and `brew bundle`, with cleanup
- Mac App Store apps, with `mas`
- local package files: a `.deb`, or a macOS `.pkg` or `.dmg`
- [a portable package integration](#portable-integrations), which picks apt, apk, or brew for the host
- npm, pnpm, and Bun global packages
- pip, pipx, and uv packages and tools
- maybe: cargo, `go install`, and gem
- maybe: flatpak and snap
- maybe: version managers, like mise, asdf, or pyenv
- maybe: a GitHub release binary, picked for the host's OS and CPU
- maybe: a whole-system upgrade, which may be just an `ensure`
- maybe: unattended-upgrades, which may be just an `ensure`

**Services**

- systemd unit, with reload
- systemd timers
- systemd user units
- [a portable service integration](#portable-integrations), which picks systemd, OpenRC, or launchd for the host
- maybe: systemd drop-ins, an `override.conf` that changes a few settings of a unit a package shipped
- [launchd agents and daemons](#launchd)
- maybe: `brew services`, Homebrew's way to keep a formula's daemon running

**Files**

- `put_files`, a map of local files to their destinations
- [A managed block in a file](#lines-in-a-file)
- [A single line in a file](#lines-in-a-file)
- unarchive
- maybe: [a remote file](#remote-file), downloaded and checked against a checksum
- maybe: a directory sync, like rsync
- maybe: one setting under one section of an INI file, like `smb.conf`
- maybe: one `key=value` line in a flat file, like `/etc/default/grub`
- maybe: a file built from fragments that several steps add to

**Users and access**

- users and groups, with group membership
- SSH: `authorized_keys`, `known_hosts`, and `sshd_config`
- sudoers drop-ins

**Containers and storage**

- Docker containers
- Docker Compose project
- [Docker images kept on the newest version](#docker-images)
- LXD or LXC
- ZFS

**The user's setup**

- git config
- a shell setup: rc lines and `PATH` entries
- per-program config, like home-manager's `programs.*` for git, ssh, or a prompt
- [macOS `defaults` keys](#macos-defaults)
- maybe: fonts

**System**

- maybe: [system settings](#system-settings) in one integration: hostname, timezone, locale, `/etc/hosts`, sysctl, kernel modules, mounts, swap, cron, logrotate, motd, and macOS power settings
- maybe: a firewall, like ufw
- maybe: wait for a port or URL

**Other**

- [A run-once marker](#run-once-marker)
- [A 1Password reader](#1password-reader)
- [Full-set cleanup, which removes what isn't declared](#removed-resources)

**Left out:**

- **Editing JSON or replacing by regex** belongs in TypeScript. A script reads the file, changes it, and writes it with `file`.
- **Databases' users and tables, DNS records, and TLS certificates** are objects inside an app or behind an API (see [Integrations worth shipping](#integrations-worth-shipping)).
- **Validating a file before it's written** is already `file`'s `validate` option.

### Integration notes

What's known so far about the ideas in [Integration ideas](#integration-ideas).

#### Homebrew

`tsinfra/integrations/brew`: a Brewfile, an `ensure` on `brew bundle check --no-upgrade` with `HOMEBREW_NO_AUTO_UPDATE` set, and nix-darwin's cleanup modes. `plan` computes the extras itself, because `brew bundle cleanup` prompts. The Brewfile goes to `brew bundle --file=-` through `input`, or is written with `file` when it's useful on its own, like for running `brew bundle --global` by hand.

#### Portable integrations

One integration over several tools, picking the one the host has, like pyinfra's `server.packages` and `server.service` and Ansible's `package` and `service`. A package integration picks apt, apk, or brew, and a service integration picks systemd, OpenRC, or launchd. Ansible's docs say its `package` covers only "the minimum intersection" of the tools' options, so a script that needs one tool's options uses that tool's integration.

#### Remote file

Like pyinfra's `files.download`, Ansible's `get_url`, and Chef's `remote_file`: fetch a URL on the host and check it against a checksum. It may be an `ensure` with a recipe, or an option on `file`, rather than an integration.

#### System settings

One integration that takes an object of the settings to set, and sets only the keys given, like hostname, timezone, locale, `/etc/hosts` entries, sysctl, kernel modules, mounts, swap, cron, logrotate, motd, and macOS power settings. Other tools have a step per setting (pyinfra's `server.hostname`, `server.sysctl`, and so on).

#### Docker images

`tsinfra/integrations/docker`: container integrations, starting with the `want: []` `ensure` that keeps running containers on the newest images (see [Recipes](./recipes.md#running-the-latest-container-images)), if the Docker container ports repeat it.

#### Lines in a file

`tsinfra/integrations/files`: a managed block between marker lines, like Ansible's `blockinfile`, Salt's `file.blockreplace`, and pyinfra's `files.block`. Maybe a single-line function too, though Ansible itself warns against overusing `lineinfile`, and pyinfra's unanchored `files.line` match also catches `#foo` when you meant `foo`. Puppet's `file_line` has the cleanest options: `line`, `match`, `after`, and `multiple`.

#### macOS defaults

`tsinfra/integrations/macos/defaults`: each `defaults` key as an `ensure`, with `defaults read` as the check and `defaults write` as the fix, and a run that restarts Dock or Finder after. `defaults read` prints booleans as `1` and `0`. Like nix-darwin, a removed key stays as it was.

#### launchd

What a port with about 100 lines of launchd handling ran into. The [waiting recipe](./recipes.md#waiting-for-a-change-to-take-effect) works around all of them.

- **`launchctl bootout` returns before the job is gone,** so a `bootstrap` straight after it fails with an I/O error. Reloading a job waits for `launchctl print` to fail before the `bootstrap`.
- **`launchctl bootstrap` returns before the job is running,** so the check after the fix waits for it with a `verify` wait (see [Steps](./steps.md#fix)).
- **A loaded job isn't a running one.** launchd keeps a `KeepAlive` job loaded while it crashes on every start, so the check reads the job's `state` from `launchctl print`, like `running` or `spawn scheduled`. systemd has the same trap, where an enabled unit isn't necessarily `active`.
- **`launchctl print` has nested `state` lines,** like `state = active` for an endpoint, so the job's own is the one indented by one tab.

#### Run-once marker

Like chezmoi's `run_once_`: save a hash of the command in the host's [saved state](./transport.md#saved-state), and check for it.

#### 1Password reader

Like chezmoi's `onepasswordRead`: run `op read` with Bun `$` on the control machine and pass the value to `file` with `secret`. Every `plan` has to read the secret to compare it, so every plan prompts.

### Maybe later

Opt-in features with no real case yet:

- **`--json`** writes the report as one JSON document on stdout instead of the text blocks, for scripts and CI. It would serialize each host's record (see [CLI](./cli.md#what-a-host-records)), with each error as its message chain, and a version field so the shape can change later. Terraform's rule for that field works: readers ignore fields they don't know, and refuse a major version they don't support. No library is needed. Diagnostic logs stay on stderr either way, so stdout is only the document. Add it when something needs to read the output.
- **A shell-quoting helper,** exporting the `quoteShellArg` tsinfra already uses for its own commands. A list of values whose shape isn't fully trusted could then go into a command's text safely, like `` `apt-get install -y ${missing.map(quoteShellArg).join(" ")}` ``, which `env` doesn't handle well, because a variable holds one string. It adds to the public API, so add it when a script needs it.
- **Host scripts found by a glob,** like `--hosts 'machines/*/host.ts'`, for a repo that keeps each machine's files together in its own folder. Discovery only reads the `.ts` files directly inside `--hosts-dir`, so today each machine gets a one-line re-export in `hosts/`, like `export { default } from "../machines/macbook/host.ts"`. tsinfra has no config file, so the glob would be on every command.
- **`tsinfra exec <host> -- <cmd>`** runs an ad-hoc command on a host's target without its script, like `pyinfra INVENTORY exec`.
- **`--fail-fast`** stops starting new hosts once one fails, like Ansible's `any_errors_fatal` and Salt's `failhard`. With `--parallel 1`, it works as a canary rollout.
- **`apply --confirm`** plans, prints the report, asks, then applies, like Terraform's `apply` prompt.
- **Retries on a fix,** like Ansible's `until`, Salt's `retry`, Chef's `retries`, and pyinfra's `_retries`. A `retry()` helper inside the fix may be enough. Waiting for a fix that worked to show is a `verify` wait (see [Steps](./steps.md#fix)).
- **`backup` on `link`,** for the first dotfiles run, where real files sit where the links go. home-manager's `-b` moves them aside and aborts if the backup already exists. If backups come back for `file`, Puppet's same-folder copy with an extension is the lightest model (see [Backups](#backups-of-replaced-files)).
- **A `tempFile` tool,** for a command that only takes a path, not `input` on its stdin (see [Steps](./steps.md#commands)). It would write the data to a temp file and remove the file when the step ends. It would be a change tool only, because a temp file a check writes is a write during `plan`. The tools have no hook for the end of a step yet, so a fix writes the temp file with `mktemp` and `cat` today. Add it when a port needs a command that can't read stdin.
- **An argument list as a command,** like `exec(["tar", "-xzf", name])`, rendered by quoting each element with `quoteShellArg`. It's safe for any value, with no variable to name, like Ansible's `command` module and Chef's array form of `execute`. Pipes, redirects, and `$VAR` don't fit it, so it would sit beside command strings, not replace them. Add it if the ports show many commands built from values.
- **A programmatic `plan()` and `apply()`** that return host records, like Pulumi's Automation API.
- **A container transport,** like pyinfra's `@docker/<name>` connector, with the same `@` syntax as `@local`: `@incus/<name>` through the local `incus` client and a configured remote, and `@docker/<name>` through `docker exec -i`. Every command already goes to `sh -s` on stdin, so only the command that starts the shell changes. Commands run as root, so `~/` means `/root`. Incus containers can just be reached over SSH, and Docker app containers are usually replaced rather than configured, so neither needs it yet. Deferred.
- **Run something before a change, only when the change will happen,** like Salt's `prereq`, which drains a load balancer before a deploy, and Chef's `notifies ... :before`. The likely shape is a `before` option on `file`, and maybe `link`, taking a command or a function given `exec`, like a fix. It runs only in `apply`, only when the comparison shows a change, and right before the write, and `plan` lists it under the change. The case is an app that writes its config when it stops, like qBittorrent: stop it in `before`, and start it with a `run` whose `after` names the `file`. A `run` with `after` already covers the half after the change, and an `ensure`'s fix can start with the stop, so neither needs a hook.
- **Reset the connection,** like Ansible's `meta: reset_connection`. A user added to a group, like `incus-admin` or `docker`, doesn't get it in commands that reuse the ControlMaster connection that logged in before the change. A rerun within `ControlPersist` reuses it too. Dropping the master makes the next command log in again. `h.reboot` will drop it too, so the two can share that code. Until then, use `sudo`, or `sg <group> -c '...'`.
- **Log in with an SSH password,** like Ansible's `--ask-pass`. Today `BatchMode=yes` stops ssh from prompting, so a host that only takes a password fails in preparation with ssh's `Permission denied (publickey,password)`. ssh can ask a helper instead of the terminal, with `SSH_ASKPASS` and `SSH_ASKPASS_REQUIRE=force` (OpenSSH 8.4 and later), the same way sudo's askpass works. The helper runs on the control machine and prints a variable, so it holds no secret. Only the connection that opens the ControlMaster logs in, so a host needs the password once per run. It fits the sudo prompt's flow: `buildHostDetails` stops a host whose `Permission denied` lists `password`, then `finishHostDetails` prompts for it, opens the connection, and goes straight on to sudo, prompting for that too if needed. Each host's prompts come together, one host at a time. A key's passphrase would come through the same helper, and ssh's prompt text tells the two apart.
- **A `path` host option,** a list of directories prepended to `PATH` in every command, like pyinfra's `_env` and Ansible's `environment`, but only for PATH. It covers the case the `shell` option is for, a tool installed outside the default PATH, like Go's. It has none of a login shell's pitfalls (see [The `shell` host option](#the-shell-host-option)).
  - **How it works:** a transport wrapper, like the one that adds the `sudo` function, starts each script with `PATH=<entries>:"$PATH"` and `export PATH`. It wraps each command after the recorder has seen it, so the record shows the script as written.
  - **Under sudo:** sudo resets PATH to its `secure_path`, so a `sudo: true` step gets the same line inside its nested shell. A `sudo` command inside a script still gets sudo's own PATH.
  - **Entries:** an entry must be absolute or start with `~/`. A `~/` entry resolves against the home directory that preparation reads, like `file`'s paths. An entry can't hold `:`, because PATH splits on it.
  - **Why not `env`:** a step's `env` sets literal values for that one step, so it can't extend `PATH`. `path` would prepend to it in every command on the host.
- **A prompt step that returns a value,** a `read` answered by the user, like `h.prompt(name, { secret: true })`, for values that only exist at run time, like a Plex claim token or a 2FA code. The script decides when to ask, like only when a `read` shows the server isn't claimed yet. It prompts in `plan` too, so later steps can show a real diff. Ansible's `pause` saves its answer the same way. It probably needs a name other than `h.prompt`, like `h.input`, because `prompt` is already the option on `h.manual` and a run that asks a person to do the work, and `h.prompt` would read like one of those (see [Manual steps](#manual-steps)).

  It reuses the sudo prompt's pieces and the terminal lock, the same way a [manual step](#manual-steps) does.

- **Ordering between integrations,** not just between steps. To be expanded.

### Removed resources

The lowest priority here, and probably never built. A step the script stops managing leaves its file, link, or package on the host, because there is no record of resources (see [No record of resources](./README.md#no-record-of-resources)). tsinfra doesn't track this, and the automatic approaches are in [Rejected](#rejected). What's left:

- **Turn a step into its removal instead of deleting it.** This is the recommended pattern, and it needs no new feature (see [Recipes](./recipes.md#turn-a-step-into-its-removal-instead-of-deleting-it)). A step deleted without this leaves what it made on the host.
- **A manifest of `file` and `link` paths on the host,** kept in the host's [saved state](./transport.md#saved-state), where `plan` only warns about paths in it that the script no longer manages. The machine stays the only source of truth. A path is the one thing that identifies a step across edits, so this list can be accurate. It wouldn't cover anything done through `ensure`. Add it only if a port shows that forgotten files are a real problem.
- **A full set whose contents can be listed.** An integration can find the extras in a set the script declares completely. nix-darwin's Homebrew `cleanup` is `none`, `check`, `uninstall`, or `zap`, and Salt's `file.directory` with `clean: True` and chezmoi's `exact_` folders delete every entry the run didn't declare. A managed folder's `plan` must list every file it would delete.

## Rejected

Recorded so the survey doesn't need redoing:

- **A run that reports nothing changed,** like Ansible's `changed_when` and Salt's `stateful` scripts, as a run function returning `{ changed: false }`. Its case, pulling images and recreating containers only when one is new, is an `ensure` on "the running containers are on the newest images", with a read-only check and `want: []` (see [Recipes](./recipes.md#running-the-latest-container-images)). The run version only made sense because it let the pull sit where a read-only check belongs, and its `plan` showed a change every time.

- **An absent form,** like Terraform's `removed`, chezmoi's `remove_`, and mgmt's `state: absent`, as an `h.remove(path)` step. Deleting a specific path is rare, and an `ensure` that the path is gone already says it and reads well. A new step kind would be a concept with no real case.

- **Removing what a deleted step did, automatically.** Terraform can because each resource's delete logic lives in its provider, which outlives the resource block. `ensure` and `run` run arbitrary commands, so tsinfra can't know how to undo them. Deleting a step is also ambiguous, because it can mean "undo this" or "stop managing this". Stopping managing `/etc/ssh/sshd_config` must not delete it, because tsinfra configures machines that already exist.

- **A saved record of steps, reporting the ones no longer in the script.** Nothing identifies a step across edits. A renamed step looks removed, and a step repurposed under the same name never reports what its old version did. A hash of its commands fails the same way, because a harmless typo fix changes the hash. Whether an edit keeps the step's purpose is known only to its author, and a declared ID would only fix renames. A list that misses things can't show a host is clean.

- **An `undo` attached to a step, run by a flag.** The step stays in the script, so the next `apply` puts the thing back. `plan` never shows the removal, a host that was down misses it, and the undo goes stale because nothing runs it. Saving it on the host, like the removal scripts `dpkg` keeps, can't save a function.

- **Pruning symlinks that point into the repo,** like a `pruneLinks(dir, repo)` step, dotbot's `clean`, and home-manager's generations. A symlink into the repo is a hint, not proof, because anything can create one.

- **Tags, targeting, and `--start-at-task`.** Tags are a non-goal, and idempotent steps make starting partway pointless.
- **`block`/`rescue`, `ignore_errors`, and continuing past a failure.** A failed host stays failed, and `inspect` handles an exit that isn't an error.
- **State-file features:** saved plans, `moved` blocks, refresh-only, generations, and rollback. Rollback is a git revert and an `apply`.
- **Closing [open changes](./steps.md#when-an-apply-doesnt-finish) by hand,** like a flag that deletes them without firing their runs. Open changes exist so nobody has to fix a host by hand. A clean apply closes them anyway, at the cost of a run that's safe to repeat.
- **Guards like `only_if`, `not_if`, `creates`, and `unless`.** `ensure`'s check covers them, and Chef's own docs show guards make why-run inaccurate.
- **Delegation and `local_action`.** The script already runs on the control machine.
- **Plugin systems for output.** JSON output covers what a reader needs.
- **Fact caching across runs, and fact systems,** like Ansible's fact cache and pyinfra's fact classes. `h.facts` is a fixed set, read when each run prepares the host, and no run trusts what an earlier one read (see [Facts](./steps.md#facts)). A script reads anything else with `h.read`.
- **Vaults and encrypted files in the repo.** TypeScript can call sops or a password manager directly.
- **Reading every step's state before any fix,** like cdist's stages and pyinfra's prepare phase. It decides on state that's stale by the time the fix runs.
- **Delayed, deduplicated notifications.** A run after both steps with `after: [a, b]` already fires once.
- **Async tasks.** They have no check mode, and SSH keepalives cover long commands.
- **Real-time watching,** like mgmt. A daemon is the full config tool tsinfra isn't.
- **Second languages for plans,** like Bolt's YAML plans and cdist's file-per-parameter types.
