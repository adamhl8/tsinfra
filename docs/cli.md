# CLI

<!-- toc -->

- [Hosts](#hosts)
- [plan and apply](#plan-and-apply)
- [Output](#output)
  - [How the report is built](#how-the-report-is-built)
  - [What a host records](#what-a-host-records)
  - [Kinds of failure](#kinds-of-failure)
- [Exit codes](#exit-codes)

<!-- tocstop -->

```sh
tsinfra plan                  # every host in ./hosts
tsinfra plan sonarr caddy     # just these
tsinfra apply sonarr
tsinfra apply sonarr --verbose
```

## Hosts

The CLI looks in `./hosts` (or `--hosts-dir <dir>`). Each `.ts` file there is one host script, whose default export is `host({ name, target, sudo? }, fn)`. The `name` is what the command line picks the host by, what the report shows, and what its saved state is kept under. Shared setup lives anywhere else and is imported like any other module.

tsinfra loads every host script before it picks any, because a host's name is in its script, not its file name. So a script's top level runs on every run, and should only define things. A name that more than one script defines fails the run, naming each script, like `more than one host script defines the host 'web': 'hosts/web.ts', 'hosts/web-old.ts'`. A script that fails to load is named by its path, because its host has no name yet.

With no host names, `plan` and `apply` run every host. An unknown name is an error that lists the names that exist.

## plan and apply

- **`plan`** reads the host's state for every step and runs no fix. See [Steps](./steps.md).
- **`apply`** reads the host's state for every step and runs every needed fix, in order, with no confirmation prompt. Run `plan` first to see what will happen.

Hosts run one at a time, in the order of their names (see [Running hosts in parallel](./roadmap.md#running-hosts-in-parallel)). Steps within a host always run one at a time, in order. A step that starts while another is running fails the host (see [Steps](./steps.md#commands)).

## Output

Each host's output is held until that host finishes, then printed as one block, so lines from different hosts never mix. A summary follows.

By default a block lists only the steps that changed, would change, are waiting, resume an apply that didn't finish, or failed, and the warnings the script logged (see [Steps](./steps.md#logs)). A host whose script made no steps and logged no logs still gets a block, with "empty script" under its name, so it's clear the host ran.

Three levels of `-v` show more, following the `-v`, `-vv`, `-vvv` convention of pyinfra, Ansible, and ssh. Each level shows everything the one before it does. `-vvv`, `-v -v`, and `--verbose -vv` all count, and more than three count as three. Every command is already recorded with its output (see [What a host records](#what-a-host-records)), so the levels only change what's printed:

- **`-v`** (`--verbose`) adds the rest of the steps, and each info log the script logged: steps that were already right as `=` lines, each read or inspect as a `·` line named by its command, and in `plan`, each run that runs on every pass as a `>` line. It also shows a long diff and every differing line in full, and a failed fix's values from before the fix.
- **`-vv`** also shows how each step ran. A diff or a comparison that took longer than 200 ms gets up to 10 seconds and shows in full. A step given options that change how its commands run gets an `options:` line under it, naming the ones it set, like `options: sudo` or `options: env { URL, PORT }, secretEnv { TOKEN }`. It names each variable but shows no value, because the values come at `-vvv`. A read or inspect given `input` or `maskOutput` names it there too. A tool call's options get the same line under its command, one level past its text, like `options: input`. A `sudo` the script writes inside a command doesn't count, because it shows in the command. It lists each command a step ran, dimmed, under a `commands:` heading after the step's other details, like `$ systemctl is-active sonarr`, in the order they ran. The logs a step's functions logged move among them, where they were logged (see Logs below). A read or inspect lists none, because its name is its command. A command tsinfra writes itself shows as its label in angle brackets, like `$ <file details script>`, because its text is tsinfra's code, not the script's. Angle brackets mark text that isn't shown, as the record's `<content as base64>` does. A command a tool call ran starts with the tool in parentheses, styled like a step's kind, like `(exec) $ curl -fsS "$URL"`, so it's clear which commands a check or fix function ran. The tools are padded so the prompts line up, and the step's other commands line up past them. A command's later lines start with `> `, like a shell's continuation prompt, so what shows under a command can't read as more of it. On a failed step, the commands come after what it found and before any hint. A `file` step's `validate` command shows in its options, not after the write script's label, so it shows in `plan` too. A step's commands never show the `sudo sh -s` that `sudo: true` wraps them in. A preparation failure lists the commands preparation ran, by their labels, like `$ <home directory>`, so it shows how far preparation got. A host that was prepared lists none, because the same commands would repeat in every block.
- **`-vvv`** also turns the `options:` line into a block, with each variable on its own row and its value, and each `secretEnv` value as `[MASKED]`. A read's, inspect's, or tool call's `input` shows as `<content>`, because the record never holds the input. A tool call's block goes under its command, before its `output:`. The values line up within each of `env` and `secretEnv`, not across them, because each is its own object. It also shows what each command printed, as `exit:`, `stdout:`, and `stderr:` rows under a dim italic `output:` heading, one level past the command's text, with their values lined up. The heading keeps the rows from reading like more of a multi-line command. A read or inspect, which lists no command, shows its `output:` heading and rows right under its line, after any options. Every command shows its exit code, even 0, and a command that couldn't run at all shows its error in place of the three rows. stdout and stderr show in full, because this level is for seeing everything, and only when the command printed something. Each has its trailing whitespace trimmed, and keeps its leading whitespace. In a step that compares the host's state, the commands, and the logs among them, go under a dim italic heading for the phase that ran them, `before:`, `fix:`, or `after:`, one level under `commands:`, with the commands one level past it, because the same check runs before and after the fix, and its output can differ. A phase that didn't run, like `after` on a step whose fix failed, gets no heading. tsinfra's own commands keep their label, so their text never shows. It's in the source, and will be in the [diagnostic logs](./roadmap.md#diagnostic-logs).
- **Secrets never show.** A secret reaches a command through a step's or a tool call's `secretEnv`, so the command's text never holds it, and `-vv` shows `"$TOKEN"` where it's used. The step's record keeps its variables, with each secret as `[MASKED]`, and the output and errors of that command and of every later command on the host are masked the same way. The report dims each `[MASKED]` wherever it shows, in an option, a value, output, or an error, and keeps the text around it in its own color. `maskOutput` masks a command's own output, for a secret read from the host (see [Steps](./steps.md#commands)). Every command is recorded, so the record is the one place to enforce that. The sudo preamble and the variables wrap each command after the recorder has seen it, so neither is recorded as part of the command.
- **A failure doesn't need them.** A failed step's error already names the command that failed and its stderr.

The same host at each level, in `apply`, with a `sudo: true` file that changes, and the run it triggers:

```
sonarr                                                    # default
  ~ change: (file) /etc/systemd/system/sonarr.service
      <diff>
  > triggered: (run) Reload systemd

sonarr                                                    # -v
  · observed: (read) uname -m
  = unchanged: (ensure) Install sonarr
  ~ change: (file) /etc/systemd/system/sonarr.service
      <diff>
  > triggered: (run) Reload systemd

sonarr                                                    # -vv
  · observed: (read) uname -m
  = unchanged: (ensure) Install sonarr
      commands:
        $ command -v sonarr
  ~ change: (file) /etc/systemd/system/sonarr.service
      options: sudo
      <diff>
      commands:
        $ <file details script>
        $ <file content>
        $ <file write script>
        $ <file details script>
  > triggered: (run) Reload systemd
      commands:
        $ sudo systemctl daemon-reload

sonarr                                                    # -vvv
  · observed: (read) uname -m
      output:
        exit:   0
        stdout: x86_64
  = unchanged: (ensure) Install sonarr
      commands:
        before:
          $ command -v sonarr
              output:
                exit:   0
                stdout: /usr/bin/sonarr
  ~ change: (file) /etc/systemd/system/sonarr.service
      options:
        sudo: true
      <diff>
      commands:
        before:
          $ <file details script>
              output:
                exit:   0
                stdout: <the file's details>
        ...
  > triggered: (run) Reload systemd
      commands:
        $ sudo systemctl daemon-reload
            output:
              exit: 0
```

```
sonarr
  ~ change: (file) /etc/systemd/system/sonarr.service
      -Restart=always
      +Restart=on-failure
  > triggered: (run) Reload systemd

immich
  ! failed: (ensure) Start Immich
      docker is missing: launch the container with the docker profile

macbook
  ~ change: (ensure) Install brew packages
  ? waiting: (ensure) Install fish plugins   needs 'Install brew packages'

Steps after a change were checked without that change, so apply may differ.

caddy     unchanged
immich    failed
macbook   1 change, 1 waiting
sonarr    2 changes
```

Each line names its status in words after the symbol. A status reads the same in `plan` and `apply`, because `plan` never changes anything the script manages, so its words have no tense, and a line needs no "would".

### How the report is built

The output is a report, not a log. tsinfra renders it from each host's [record](#what-a-host-records) with its own small formatting functions, because no library draws this layout. A logging library formats one event per line, with a level and a timestamp, and would not help with blocks, aligned columns, or diffs.

- **Streams.** The whole report goes to stdout, failures included. stderr is only for tsinfra's own errors, the sudo password prompt (see [Transport](./transport.md#sudo)), and the progress line. The errors are a usage error, or hosts that can't be discovered or loaded. Those print through Optique's `printError`, so they look like the parser's own errors. They happen before any host runs, so they never mix with a report. A theme passed to both `run()` and `printError` makes the `Error:` label red and bold. Optique colors stderr only when it is a terminal.
- **The progress line** says what tsinfra is doing until the report replaces it. It shows `Preparing 3 hosts...` while the hosts are prepared, then `Planning host 'sonarr'...` or `Applying host 'sonarr'...` while each one runs, dim, with the host's name in the value color. Once a step starts, the line adds it the way the report shows it, like `Applying host 'sonarr' · (ensure) Install caddy...`.
  - **It reads the running step on a timer,** every 100 ms, from the host's record, where the session puts each step's record when the step starts. It redraws only when a new step starts, and keeps the last one between steps. A step that finishes between two reads never shows.
  - **It always fits on one line.** It shows only the first line of a step's name, like a multi-line command, and cuts the whole line to one column short of the terminal's width, with `…`. A line that wrapped would leave rows that clearing can't reach.
  - **It's erased** before the sudo password prompts and before each host's block prints, so the finished output is only the report.
  - **It prints only when stderr is a terminal,** so CI and a redirected stderr get none of it.
  - **A host script's own `console.log` prints onto the end of it,** because the line has no newline, which is one reason a script logs with `h.log` (see [Steps](./steps.md#logs)). [Live progress](./roadmap.md#live-progress) replaces it.
- **Colors** come from [picocolors](https://github.com/alexeyraspopov/picocolors). It follows `NO_COLOR`, `FORCE_COLOR`, and `--no-color`, and prints plain text when stdout is not a terminal. `util.styleText` from `node:util` does the same, but its behavior depends on each runtime's `node:util`, and picocolors' rules are its own. Tests set `NO_COLOR` in the test preload, before anything imports picocolors.
- **Stages.** A host's record becomes text in six stages, each with one job:
  - **Model** (`report/host-block/`) turns the record into blocks, entries, and details, with the level each detail shows from.
  - **Filter** (`report/filter.ts`) keeps only the pieces that show at the run's level, by the levels the model gave them. The stages after it format whatever is left, and the structure gets only the diff limits that follow from the level, for its limit notes.
  - **Palette** (`styles.ts`) holds the looks several elements share on purpose, like red for what's on the host and green for what the script wants, so a `got:` value and a diff's `-` line always match. It's the only place picocolors is used. Its styles mute each `[MASKED]` in the text they color, so every element shows it the same way, and recorded text in the terminal's own color goes through its `stylePlain`.
  - **Elements** (`report/format/elements/`) each format one element of the output from its data, like a status, a kind, a label, or a value. An element decides how something looks, and structure decides what it says. So an element adds its own markup, like the parentheses around a kind, the quotes at a value's edges, or the `(none)` marker, and picks its own look from the palette, so it never takes a style. It holds none of tsinfra's words. It doesn't know where it ends up. An element function is named after its element, like `labelElement`, and every function that starts with `format` is structure. Elements look alike only by choice, like a kind and the `<content>` marker, which are both muted, so either can change alone. The files are named after what their elements are about, never after a layout shape like a row. A formatter for one kind of data, like a file's size, stays private next to its caller, and its text can go through an element after it.
  - **Structure** (`report/format/details/`, the rest of `report/format/`, and `report/summary.ts`) puts elements together into a detail's rows or an entry's lines. It adds separators, like the colon after a status or the `, ` between counts, and every word: label and heading names, sentences, count phrases, and the words for the model's data, like a warning's or a hint's kind. Each detail kind has its own file in `details/`, so its words live with it. What several of them share, like a row's layout or how a mode or an owner reads, is in `details/shared/`.
  - **Layout** (`report/format/layout.ts`) pads and indents the rows into columns.
- **Status lines.** A host's block is its name, then its host warnings, then its note, if it has one, then its entries. The note is about the whole host, and shows once, muted and italic, on a line under the name: "empty script" for a host that recorded no entries and didn't fail, or "an earlier apply didn't finish, so follow-ups that didn't complete still trigger" for one with a `resume` step. Each entry is a status line, with its details and any error on the lines under it, or a log the script logged between steps (see Logs below). A status line starts with the entry's status, as a symbol and a word in the status's color, then an uncolored colon, like `~ change:`. Then comes the step's kind in dim parentheses, like `(file)`, and then its name. Nothing is padded to match the other entries, so each entry stands on its own, and one long name doesn't push the rest of the block to the right. The parentheses keep the kind apart from the name without color. A failure no step owns shows `(preparation)` or `(host fn)` in place of a kind, also in italics, so it doesn't read as a kind of step (see [Kinds of failure](#kinds-of-failure)). A `changed` step from `ensure`, `file`, `link`, or `dir` is `~ change`, and a `ran` step from `run` is `> triggered`, because a step it follows changed. A `ranFromOpenChanges` run is `> triggered` too. A `ranAlways` run is `> always`, because it runs on every pass rather than after a change: its `after` is `"always"`, or the only steps it follows that changed are runs like it. A `resume` step is `^ resume` in cyan, because it's right, but its change is still open from an earlier apply that didn't finish (see [Steps](./steps.md#when-an-apply-doesnt-finish)). Any failed step is `! failed`, because the status matters more than the kind once something broke, and the error already says what failed. In `--verbose`, every other step that was already right is `= unchanged`, whatever its kind, so it doesn't rely on color to tell it from a change. A run whose trigger didn't fire is `= unchanged` too, because nothing needed doing. A read or inspect has its own `observed` status, so it gets a gray `· observed` rather than `=`.
- **Failures.** A failed step shows its error's message chain on indented lines under it, in bright red, so it stands apart from a red `got:` value. Its `!` and the host's `failed` in the summary are bright red too. That includes a failure the script caught inside the step, because the step still fails. The details a step found, like `got:` and `want:`, are indented further and are not red, because they are not the error. A host function failure is the block's last `!` line, just `(host fn)`, with its error under it the same way, then the note "thrown in the host function, outside any step", because `host fn` alone doesn't say the failure came from the script and not the host. A preparation failure never ran the script, so its block has one `!` line, `(preparation)` and its target (like `(preparation) web.lan`). A preparation failure and a saved state failure name the target, because they're about work tsinfra did on the host. A host function failure names nothing, because the host function runs on the control machine, and the block's header already names the host. Neither error is wrapped in "failed to run host" or "failed to prepare the host", because the block's header names the host and the kind says where it failed. A failure can have a hint under it, in italic yellow, with no label, saying how to fix it. A host that leaves `sudo` off and fails in a step whose own `sudo` needed a password gets "sudo needs a password on this host, so set the sudo option on host()" under that step (see [Transport](./transport.md#sudo)).
- **Failure details.** A failure that still differs after its fix shows its `after` values, then any stderr that can explain it, from its `fix` and `after` phases. A phase that ran one command, which wrote to stderr, gets a `command:` row and a `stderr:` row, so each label names its own value. It's clear what that stderr relates to, because that command is all the phase ran. A phase that ran several commands, any of which wrote to stderr, can't say which one matters, so it gets a note instead: "some commands during the fix wrote to stderr, run with -vvv to see what they printed", or "after the fix" for the `after` phase. `-vvv` leaves the note out, because each command's stderr already shows under it. Commands tsinfra wrote itself never count. The `before` phase never shows here, because it ran before the fix, so it can't explain the state after it. A failed fix, or a compare after the fix that failed, shows only its error, which already holds its stderr. `--verbose` adds the values from before the fix under a "values before the fix" note, which is there because they may no longer be true.
- **Values** are cyan when they came from the script or the host, like the command in a `stderr:` row and the command a read or inspect is named by. The stderr in that row is bright red like an error, so it stands apart from its command. That sets them apart from tsinfra's own words. A `got:` value is red and a `want:` value is green, like a diff's `-` and `+` lines. The labels, like `got:`, are dim, so the values stand out. A key of a record, or of an option's variables, is cyan like a value, with a dim colon, because the script or the host named it, and it follows the same rules as a value, so an empty key shows as `''`. Whatever tsinfra names is a dim label: `got:` and `want:`, a set's `missing:` and `extra:`, an option's name, and a directory's `mode:`. So a key never reads as one of tsinfra's labels, and a nested set's `missing:` row can't pass for a key called `missing`. A multi-line value's later lines line up under its first line's text.

  A string shows in its color alone, with no quotes. Where it can't show as itself, it gets a dim marker or quotes:

  | Value or line                               | Shows as    |
  | ------------------------------------------- | ----------- |
  | Empty, a whole value or one of its lines    | `''`        |
  | Only whitespace, like `"  "`                | `'  '`      |
  | Leading or trailing whitespace, `" active"` | `' active'` |
  | A side of a change that has no value        | `(none)`    |

  The markers are dim, like `[MASKED]`, because they're tsinfra's, not the value. An empty value's quotes are the same quotes that show whitespace, so it reads as a string with nothing in it, and `""` and `"  "` never look the same. The quotes around whitespace stay uncolored, so they don't read as part of the value. `(none)` is for a key only one side of an object has. It's also italic, like a note, because it's tsinfra saying nothing is there. It keeps its parentheses, so a value of `none` can't pass for it when the report has no color.

  Italics mark a value that isn't a string but could pass for one. A boolean or a number prints as text a string could hold too, like `true` or `501`, so it's italic. `null`, a nested list, a nested set, and a nested record are italic too, and show on one line as JSON, with no spaces, a record in its own side's key order, like `{"policy":"always"}`. A `Set` shows as `Set` before its items, like `Set ["fd","jq"]`, at any depth, because JSON has no set, and a set must never look like a list. An owner row is where this matters most: a user given as the name `"501"` shows plain, and one given as the uid `501` shows italic. A value tsinfra renders into its own format, like a mode or a size, can't pass for a string the script gave, so it shows plain. A value that's hard to read alone, like an exit code, is described in words, like `exit code 1`, and the description is italic as a whole. Without color, a string `true` and a boolean `true` look the same, but one comparison never mixes the two.

  These rules cover compared values and the values a script gave, in every step's rows and the `options` block. Commands and their output show as they are, because they're for reading, not comparing.

- **Colors** follow the status: a summary's change count matches `~` and `>`, and its waiting count matches `?`. The plan reminder is dim, so the host lines stay the main thing in the summary. A step's status reason follows its name after a gap of three spaces, dim, so the name stays the focus. It isn't italic like a note, because it's part of the status line: it says why the step has its status. A waiting step's reason is `needs 'A', 'B'`. A `ranFromOpenChanges` run's is "triggered because it didn't complete in an earlier unfinished apply". It shows at the default level, with its line, and so does the host's note about the unfinished apply, because the case is rare and should always be explained. A failed entry never gets a reason.
- **Options.** The `options:` heading is dim and italic, an option's name is dim like other labels, because tsinfra names its options, and its variables' names are cyan like a record's keys, because the script names them. Its values are styled like other values, with the same markers and quotes. `[MASKED]` and `<content>` are dim, because they're tsinfra's markers, not values the script gave. On the line, an object's variable names go in braces after its name, like `env { URL, PORT }`, with the braces dim. A colon there would nest under `options:`, and the braces keep one object's names apart from the next. It's the first of a step's details, and on a failed step it comes after the error, like its other details. A tool call's options go under its command instead, before what it printed. Only options the step or call set show, so `sudo: false` and an empty `env` never do. Only options whose effect shows nowhere else in the report show: `sudo`, `env`, and `secretEnv`, `input` and `maskOutput` on a read, an inspect, or a tool call, `file`'s `validate`, as the command it built, `secret`, and `overwrite: false`, `link`'s `force`, and `ensure`'s `verify: false`. A step that used one of those can look the same as one that didn't. `want`, `content`, `mode`, `user`, `group`, `needs`, and `after` already show as values, diffs, attribute rows, notes, or a status and its reason, and `check` and `fix` show as commands. The shell options come first, then the step's own, in the order they were recorded.
- **Commands.** From 2, a step's commands show under a dim italic `commands:` heading, each on its own dim line as `$ cmd`, in the order they ran, so they read as background next to the details. A command tsinfra wrote itself shows as its label in angle brackets, like `$ <file details script>`. A command's later lines start with `> ` in the prompt's color, and line up under its first line's text. A command a tool call ran starts with its tool, muted in parentheses like a step's kind, in a column of its own that a step with no tool calls leaves out. From 3, a step that compares the host's state groups its commands under a heading for each phase, and what each command printed goes under it, under an `output:` heading one level past its text. They come after a step's other details, warnings included, and before any hint. From 2, a step's logs show among its commands, each after the commands recorded before it was logged, duplicates included. A log's `(log)` tag sits in the tools' column, padded like a tool, so it reads as a sibling of the commands, not as a command's text or output. A step that logged but ran no commands still gets the `commands:` heading. A read or inspect lists none, because its name is its command. A preparation failure lists the commands preparation ran, under its error and before any hint, and a host that was prepared lists none.
- **Warnings.** A step that worked but needs a look, like a link to a missing path, gets a `warning:` line under its details, with the label in bright yellow, so it stands apart from the plain yellow of a change. A warning makes its step show even when it was already right, without `--verbose`. The step records the warning's kind where it finds it, and the report picks the words. A step that finds the same warning before and after its fix, like a link whose target is still missing, shows it once. A failed step shows its warnings too, after what it found, because the step found them before it failed. A warning isn't drift, so it doesn't change the exit code.
- **Host warnings.** Something about the whole host that needs a look gets a `warning:` line under the host's name, before its note and entries. Today that's a fact the host printed a value for that tsinfra has no name for, like `warning: unknown CPU architecture -> armv7l (h.facts.arch)`: the fact, the value the host printed, and where the script reads it (see [Steps](./steps.md#facts)). A line under it asks you to report the value, in italic yellow like a hint. It isn't a hint, because it's the same for every value tsinfra has no name for, and nothing found it on the host. Preparation records them, so they show in `plan` and `apply`, at every level. A host warning isn't drift either.
- **Logs.** A log the script logged outside a step (see [Steps](./steps.md#logs)) is an entry of its own, in script order with the steps, and not a status line, because it has no kind or name. It shows as a dim `(log)` tag, then its kind's label, then its text: `(log) warning: <text>` or `(log) info: <text>`. The tag is in parentheses like a step's kind or a command's tool, because it says where the line came from, so the script's words never pass for tsinfra's own warnings, which have no tag. `warning:` is bright yellow, like a step warning's label, so it stands out, and `info:` is dim, like `· observed`, so it reads as background, each with its colon. The text is in the terminal's own color, because it's the script's own words, not a name or a value. The label and the text are one aligned row, so a multi-line log's later lines line up under its first line's text, like a multi-line value. A warning shows from 0, and an info from 1. A log isn't drift, so it doesn't change the exit code. A log a step's function logged shows under its step instead, after the step's warnings, the same way and at the same levels. Where it shows says which it is: a log outside a step is an entry of its own, and a step's log is one of its details. The label and the text are an aligned row in a column of their own, so a long label doesn't push the step's `got:` and `want:` values right, and a multi-line log's later lines still line up under its first. Below 2, each distinct log shows once, by kind and text, in the order it was first logged. From 2, every one shows among the step's commands instead (see Commands above). A failed step shows the logs it logged before it failed.
- **Levels.** Every piece of a block has the lowest level it shows at: the host's note, a step's own line, each part of its note, each detail under it, and the pieces inside a detail, like an option's value or what a command printed. A piece's level comes from what it is, like 1 for the line of a step that was already right, 2 for the options line, and 0 for a warning. A `ranAlways` run's line is the one piece whose level also depends on the mode: 1 in `plan`, where it's never news, and 0 in `apply`, where it ran. A piece can also stop at a level, like the "run with -vvv" note, which goes away at 3, where the stderr it points at shows. Where something shows can be a piece too: a step log's place among the commands shows from 2, and below that the log is a row under the step. A piece shows once its own level is reached, or when anything inside it shows, and a step that shows always prints its own line. So a warning, at 0, shows its step at the default level, even when the step was already right. The report builds every piece for every step, then keeps the ones the level shows, before it lines up the columns, so a hidden piece never widens one. The summary counts what those kept blocks show, and the exit code reads the full blocks, because drift is a fact about the host, not about what the report shows. A diff, and a string `ensure` value's rows, are the exception. Each is one piece at every level, and the level only sets its limits, because computing a full diff only to drop it would be slow.
- **A host with nothing to show** gets no block, only its line in the summary. That includes a host whose script logged only info logs, at the default level. A host whose script made no steps and logged no logs isn't one, because its "empty script" block shows that it ran.
- **The summary** has one line per host: `unchanged`, `failed`, or a count of changes. The count is of the `changed`, `ran`, `ranAlways`, and `ranFromOpenChanges` lines the block shows, so it matches the `~` and `>` lines above it. A `ranAlways` run counts in `apply`, and in `plan` only from `-v`, where its line shows. A `resume` step isn't counted, because it changed nothing. A count of warnings follows, like `unchanged, 1 warning`, so one isn't lost once the blocks have scrolled away. It counts the host warnings, the step warnings, and the warn logs the block shows, a step's once for each distinct text however many times it was logged, and never an info log. In `plan`, when there's drift (see [Exit codes](#exit-codes)), it starts with the reminder that steps after a change were checked without it (see [Steps](./steps.md#what-plan-can-and-cannot-show)).
- **Diffs** come from jsdiff (the `diff` package), not hand-written code. It is the standard line-diff library for JavaScript, has no dependencies, and returns hunks with context as data, which the report colors itself. A file's text content shows as a diff. A diff shows 1 unchanged line around each change. Each line is numbered by where it sits in `want`, so a removed line, which isn't in `want`, has no number, the way Zed shows a combined diff. A dim rule separates the hunks, and another frames the diff above and below, so it stands apart from a `stderr:` row or a `mode:` row after it. A diff longer than 15 lines, counting the rules between hunks, shows "long diff (N lines)" instead, which suggests `--verbose`. A diff that takes longer than 200 ms to compute shows "diff took too long to compute", which suggests `-vv`, because that level allows 10 seconds. Each note names the flag that shows what it hides.
- **A string `ensure` value** shows as `got:` and `want:` rows under its step, not as a diff, because a check's output has no lines for numbers to point to. A multi-line value shows only the lines that differ, which jsdiff picks, so a long list with one change stays short. Each line follows the rules in Values, so an empty line or a trailing space still shows. An empty value shows as `''`, and a side whose lines are all in the other side has no row, like a lone `want:` row for a missing package. The rows don't say where in the value a line sits, so a pure reorder shows the same lines under both. More than 15 differing lines show "N lines differ", which suggests `--verbose`, and lines that take longer than 200 ms to compare show "values took too long to compare", which suggests `-vv`. A boolean or an exit code shows nothing, because the step's name says what yes and no mean.
- **A list `ensure` value** shows as a diff from the host's list to the wanted one: an item only the host has gets `-`, an item only `want` has gets `+`, and one unchanged item on each side of a change shows plain. It's framed, ruled between hunks, and limited like a `file` diff, with the same notes for a long diff and a slow one, because it's as unlabeled as one, so the rules set it apart from the rows around it. It has no line numbers, because a check's output has no lines for them to point to. Each item follows the rules in Values, in the current color after a `-`, the wanted color after a `+`, and the terminal's own color when unchanged, so an empty item shows as `''` and a trailing space shows quoted.
- **A set `ensure` value** shows as a `missing:` row, with what `want` has that the check didn't find, in `want`'s order, then an `extra:` row, with what the check found that `want` doesn't have, in the check's order. A side with nothing has no row. Each item follows the rules in Values, in the wanted color for `missing` and the current color for `extra`. More than 15 differing items show "N items differ", which suggests `--verbose`.
- **An empty list, set, or record `want`** shows what the check found, because there's nothing to compare it with: a list's or a set's items on a `found:` row, and a record's keys under a `found:` heading, each with its value and no `->`, and a nested value on one line. The items are cyan, like other values from the host, with no `-`, `+`, `extra:`, or `(none)`, because what an item means depends on the check, like an outdated package, which the fix upgrades and doesn't remove. More than 15 lines show "N items found" or "N keys found", which suggests `--verbose`.
- **A record `ensure` value** shows a row per key that differs, labeled by the key, from the host's value to the wanted one, in `want`'s key order, then the keys only the check found. A side without the key shows `(none)`. A key that holds a nested record, list, or set on both sides, or on one side with the other side lacking the key, is a heading, with what differs under it, indented. A heading stays out of the column the other rows line up in, because it has no value.
  - **A nested record** shows its keys that differ on the rows under its heading, lined up among themselves.
  - **A nested list** shows a diff like a list `want`'s, ruled between hunks, but with no rule above or below, because the heading and the indent already set it apart. An item that's an object or an array shows as one line of JSON, so a changed item is one `-` line and one `+` line. A diff that takes too long shows the slow-diff note in its place.
  - **A nested set** shows `missing:` and `extra:` rows, like a set `want`'s.
  - **A side without the key** counts as an empty one of the other side's kind, so a list only one side has shows as all `+` or all `-` lines, and a set as one `missing:` or `extra:` row.
  - **Two kinds of value at one key,** like a list and a set, or a string and a record, show on one row, each side as one line of JSON. So does an empty record, list, or set against a side without the key, because it has nothing to show under a heading.
  - **More than 15 lines,** counting every heading, item, and row, show "N keys differ", counting the top-level keys, which suggests `--verbose`.

There's no `--json` mode yet (see [Maybe later](./roadmap.md#maybe-later)).

### What a host records

The output is built from a record of each host's run. It holds the commands its preparation ran, the host's warnings, one list of entries, and the host's failure, if it failed. The entries are the steps that finished and the logs made outside a step, in the order the script made them.

- **Preparation's commands** are every command it ran for the host, on the control machine and on the host: `ssh -G`, the reads of the home directory and the user, the sudo checks, and the askpass helper write. A sudo password check records `<sudo password>` in place of the password, so the password never reaches the record. The saved state read isn't one of them, and neither is any saved state write, because they're tsinfra's own file (see [Transport](./transport.md#saved-state)).

- **The host's warnings** are what preparation found about the whole host that worked but needs a look, like a fact the host printed a value for that tsinfra has no name for. Each is recorded as its kind, like `unknownFact` with the fact and the value the host printed, and the report picks its words. The record keeps each warning every time it's found, and the report shows each distinct one once.
- **The failure** is the host's only one, because nothing runs on a host once it has failed. It records its error, its kind (see [Kinds of failure](#kinds-of-failure)), and any hints for it. A hint is recorded as its kind, like `unknownHostKey` with the target, and the report picks its words. The kind comes from where the host was when it failed: in preparation, in a step, or in the host function outside any step. A host whose preparation failed has no steps.
- **A step** records its kind (`read`, `inspect`, `ensure`, `run`, `file`, `link`, or `dir`), its name, and its status. A read or inspect has no name, so it records its command. A step records the options it set that the report shows, by name, as one record: first its shell options, the ones that change how every command in it runs (`sudo`, `env`, and `secretEnv`), then its own, like `file`'s `validate` command or `overwrite: false`. An option at its default isn't recorded, and each secret value is `[MASKED]`. Its commands are recorded as the script wrote them, without the `sudo sh -s` around them or the prelude that sets the variables, so the options are what say those were there. The record holds plain values only: `validate` as the command it built, because the script passed a function, and a read's or inspect's `input` as `<content>`, because the input can be a secret, and it can be large. A step's handler records its own options right after validating them, through a function the recorder gives it, like `converge`'s, so a failure can't lose them. The step that's running is kept apart on the host's record until it ends, so the record always says which step is running. A step that finishes joins the host's entries, in the order the script called them, with its status.
- **A step's entries** are every command that ran while it was running, including those from reading its state and from its fix functions, and every log its functions logged, in the order they happened. Where they sit follows how the step works. A step that does its work once (a `run`, `read`, or `inspect`) holds them as one list. A step that compares the host's state (a `file`, `link`, `dir`, or `ensure`) holds its check before the fix, its fix, and each check after the fix, and each part holds the entries that ran in it, so where an entry sits says which part ran it. Each check also records when it started and what it found. A read or inspect has exactly one command.
- **A command** records the command, its stdout and stderr, and its exit code. A command that could not run at all records the error instead. A command tsinfra wrote itself also records a short label, like `file details script`. A command given `input` records only the command as the script wrote it. A command a tool call ran also records the call: the tool's name, like `exec`, and the options the call set. They're recorded like a step's, with defaults left out and `input` as `<content>`. A read's or inspect's command records no call, because the step holds its options.
- **A check's comparison** is what it found when it compared the host with what the step wants: the values it compared and whether they matched. A check that failed before it compared has none. A step that waited on `needs` has no check before the fix, and a step with no fix, or with `verify: false`, has no check after it.
- **A waiting step** records the names of the needed steps it waited on.
- **A step's warnings** are what its code found that worked but needs a look, like a link's missing target. Each is recorded as its kind, like `missingTarget` with the target, and the report picks its words. A step that finds the same warning twice, like before and after its fix, records it both times, and the report shows it once.
- **A log** records its kind, `info` or `warn`, and its text, masked like everything else. A log made outside a step is an entry of its own. A log a step's function made is an entry of the step that was running, in the check or the fix that was running, if any, so the report places it among the step's commands by where it is in the entries. A command is recorded when it starts, so a log made while a command runs comes after it.
- **Secrets are masked as they're recorded.** The session keeps the host's known secrets, from each step's and each tool call's `secretEnv` and each `maskOutput` command, and replaces each one with `[MASKED]` in everything it records from then on, so the record never holds a secret. A comparison records what differs, worked out before masking, and the report only formats it, so a value that differs only in secrets shows as `[MASKED] -> [MASKED]` rather than not at all. Preparation never sees one, so it masks nothing.

A step returns its one status, or an error. Everything else is recorded as it happens: its shell records commands, `converge` records its checks and their comparisons, and the step's own code records its options and warnings where it finds them. So a failure keeps what the step found before it.

A step's status is `unchanged`, `changed`, `ran`, `ranAlways`, `ranFromOpenChanges`, `waiting`, `resume`, or `observed`. `changed` means the host's state differed. `ran` means a step a run follows changed, other than a `ranAlways` run. `ranAlways` means a run runs on every pass, because its `after` is `"always"`, or every step it follows that changed is a `ranAlways` run. `ranFromOpenChanges` means only changes still open from an earlier apply triggered a run. `resume` means a change step was right, but its change is still open from an earlier apply. `waiting` means a step it needs would change. A read or inspect is always `observed`. Each kind gets only its own statuses, so only a step that compares the host's state can be `waiting` or `changed`, and only a run can be `ran`, `ranAlways`, or `ranFromOpenChanges`. The record is the same in `plan` and `apply`, and so is each step's status line, though `plan` shows a `ranAlways` run's line only from `-v`. A changed step's details come from its `before` comparison, so `apply` can show what a step changed too.

A failed step has no status. Its record never joins the host's entries. The host's failure holds it, with its error, so the fact that it failed lives in one place, and the report shows it after the other entries. That includes a failure the script caught inside the step. Steps called after the host failed throw without running, so they are not recorded, and the step that failed is always the last one. A failure that is not a step's, like a bug in the script, is a host function failure.

### Kinds of failure

A failure is one of five kinds, named after what it stops.

- **A startup failure** stops the run before any host exists, like a bad flag, no `hosts/` directory, or a host script that won't load. It prints to stderr as tsinfra's own error, and there's no report (see [How the report is built](#how-the-report-is-built)).
- **A preparation failure** stops one host while it's prepared, before its script runs, like an unreachable host or a sudo password prompt that was skipped. Its block shows `(preparation)` and the host's target, like `(preparation) web.lan`.
- **A host function failure** is anything thrown during the host function that no step owns, like a bug in the script. It's the block's last line, just `(host fn)`, with a note that it was thrown in the host function. It names no target, because the host function runs on the control machine.
- **A saved state failure** happens after every step of a host ran in `apply`, when tsinfra can't close the host's open changes, like when it can't delete `~/.tsinfra/state/<name>.json`. Its block shows `(saved state)` and the host's target, with a note that the next apply shows the steps that changed as `resume`, and that they still read as changed to the script.
- **A step failure** belongs to the step that was running, and shows on that step's status line. That includes a failure the script caught inside the step.

Every kind but a startup failure fails only its own host, so the other hosts still run, and the run exits 1.

## Exit codes

|         | `0`      | `1`             | `2`      |
| ------- | -------- | --------------- | -------- |
| `plan`  | no drift | any host failed | drift    |
| `apply` | success  | any host failed | not used |

`plan` exiting 2 makes a drift check in CI or a cron job a one-liner. `apply` never exits 2, because a run that changed things succeeded.

`plan` exits 2 on drift: a change that `apply` doesn't make on every pass, which is every change but a `ranAlways` run. A step that reads the host's state and found it different from the script is `changed`, which is drift. A triggered `run` is drift too, but it never decides the exit code, because in `plan` a step it follows changed in the same host, and that step is drift already. See [Steps](./steps.md#run). A `ranAlways` run makes its change on every pass, so it isn't drift, and it's hidden at the default level, so a plan whose only change is one shows `unchanged` and exits 0. A `ranFromOpenChanges` run, which only changes still open from an earlier apply triggered, is drift on its own: nothing in the pass explains it, and `apply` would run it (see [Steps](./steps.md#when-an-apply-doesnt-finish)).

A failed host wins. `plan` exits 1 when any host failed, even if another host has drift, because the plan for the failed host is incomplete.
