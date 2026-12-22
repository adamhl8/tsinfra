import type { HostOptions } from "#core/hosts/host.ts"
import type { HostFacts } from "#core/hosts/prepare/host-details/facts.ts"
import type { HostMeta } from "#core/hosts/prepare/host-meta.ts"
import { createCallStep } from "#core/session/call-step.ts"
import type { CliContext, HostSetup } from "#core/session/context.ts"
import { handleDir } from "#core/session/handlers/dir.ts"
import type { DirOptions } from "#core/session/handlers/dir/options.ts"
import { dirOptionsSchema } from "#core/session/handlers/dir/options.ts"
import { handleEnsure } from "#core/session/handlers/ensure.ts"
import type { EnsureOptions } from "#core/session/handlers/ensure/options.ts"
import { ensureOptionsSchema } from "#core/session/handlers/ensure/options.ts"
import { handleFile } from "#core/session/handlers/file.ts"
import type { FileOptions } from "#core/session/handlers/file/options.ts"
import { fileOptionsSchema } from "#core/session/handlers/file/options.ts"
import type { FileContent } from "#core/session/handlers/file/resolved-content.ts"
import type { InspectOptions } from "#core/session/handlers/inspect.ts"
import { handleInspect } from "#core/session/handlers/inspect.ts"
import { handleLink } from "#core/session/handlers/link.ts"
import type { LinkOptions } from "#core/session/handlers/link/options.ts"
import { linkOptionsSchema } from "#core/session/handlers/link/options.ts"
import type { Log } from "#core/session/handlers/log.ts"
import { handleManual } from "#core/session/handlers/manual.ts"
import type { ManualOptions } from "#core/session/handlers/manual/options.ts"
import { manualOptionsSchema } from "#core/session/handlers/manual/options.ts"
import type { ReadOptions } from "#core/session/handlers/read.ts"
import { handleRead } from "#core/session/handlers/read.ts"
import { handleRun } from "#core/session/handlers/run.ts"
import type { RunOptions } from "#core/session/handlers/run/options.ts"
import { runOptionsSchema } from "#core/session/handlers/run/options.ts"
import type { ChangeStepResult } from "#core/session/handlers/shared/change-step-result.ts"
import type { SetWant } from "#core/session/handlers/shared/ensure/comparison/set.ts"
import type { WantOf } from "#core/session/handlers/shared/ensure/want.ts"
import type { InspectResult } from "#core/session/handlers/shared/tool-call.ts"
import { toolOptionsSchema } from "#core/session/handlers/shared/tool-call.ts"
import { createLog } from "#core/session/log.ts"
import { createScriptBoundary } from "#core/session/script-boundary.ts"
import type { StepKind } from "#core/session/step.ts"

// Extend `Record<StepKind, unknown>` so a step kind with no method fails to compile.
/**
 * What a host's function is given. Each call to a step's method is one step, and steps run one at a time at the top
 * level.
 */
export interface Host<O extends HostOptions = HostOptions> extends Record<StepKind, unknown> {
  /** What the script is given about the host besides its steps, like its name. `O` is the type of its options. */
  readonly meta: HostMeta<O>
  /** What tsinfra read from the host before the script ran, which nothing in a run would change, like its CPU. */
  readonly facts: HostFacts
  /**
   * Records a log for the report, which shows it under the step whose function logged it, or between the steps around
   * it. A message that isn't a non-empty string fails the host and throws.
   */
  readonly log: Log
  /**
   * Runs `cmd` on the host and returns its stdout, trimmed. It must not change what the script manages, because it also
   * runs during `plan`.
   *
   * A non-zero exit fails the host and throws. Catching it does not recover the host. Use `inspect` when a non-zero
   * exit is a legitimate answer.
   */
  read: (cmd: string, options?: ReadOptions) => Promise<string>
  /**
   * Runs `cmd` on the host and returns its stdout and stderr, both trimmed, and its exit code. It must not change what
   * the script manages, because it also runs during `plan`.
   *
   * A non-zero exit is an answer, not a failure. Only a command that can't run at all fails the host and throws.
   */
  inspect: (cmd: string, options?: InspectOptions) => Promise<InspectResult>
  /**
   * Writes `content` to `path`, and manages the file's mode, user, and group when they are given. A leading `~/` means
   * the SSH user's home. In `plan` it only reads the file's state, and shows a diff of what would change.
   *
   * A path that is a symlink or isn't a regular file fails the host and throws. So does content that can't be read,
   * like a missing local file, and a failed write.
   */
  file: (path: string, content: FileContent, options?: FileOptions) => Promise<ChangeStepResult<"file">>
  /**
   * Makes `path` a symlink to `target`, on the same host, and manages its user and group when they are given, and the
   * target's mode and owner with `targetAttributes`. Both must be absolute, and a leading `~/` means the SSH user's
   * home. In `plan` it only reads what's at the path and the target.
   *
   * A regular file or an empty directory at the path fails the host and throws, unless `force` is set. So does a
   * directory with files in it, always, and a failed write. So does a target attribute an earlier step set
   * differently.
   */
  link: (path: string, target: string, options?: LinkOptions) => Promise<ChangeStepResult<"link">>
  /**
   * Makes sure `path` is a directory, and makes it and any parents it's missing when it isn't. Manages its mode, user,
   * and group when they are given, but not its parents', which get the default mode and owner. It must be absolute, and
   * a leading `~/` means the SSH user's home. In `plan` it only reads what's at the path.
   *
   * A symlink, a regular file, or anything else at the path fails the host and throws. So does a failed write.
   */
  dir: (path: string, options?: DirOptions) => Promise<ChangeStepResult<"dir">>
  /**
   * Compares what `check` gives to `want`, and in `apply` runs `fix` when they differ, then checks again. In `plan` the
   * fix never runs.
   *
   * A failing fix fails the host and throws, and so does a check after it that still differs, which fails verification.
   */
  ensure: EnsureMethod<"ensure">
  /**
   * Compares what `check` gives to `want`, like `ensure`, and in `apply` runs `fix`, when there is one, when they
   * differ. When the check still differs, it prompts a person to do what `prompt` says, verifies at each Enter, and
   * moves on once the check matches. A fix that's enough never prompts. In `plan` the fix never runs, and it never
   * prompts.
   *
   * A failing fix, a prompt with no terminal to show it on, or Ctrl-D at the prompt fails the host and throws.
   */
  manual: EnsureMethod<"manual">
  /**
   * Runs `command`, a command or a function given `exec`, or prompts a person with `prompt`, when a step in `after`
   * changed, or on every pass with `after: "always"`. Enter at the prompt means the person's work is done. It doesn't
   * read the host's state, so it never counts as drift. In `plan` it never runs, and reports changed when it would.
   *
   * A failing command, a prompt with no terminal to show it on, or Ctrl-D at the prompt fails the host and throws.
   */
  run: (name: string, options: RunOptions) => Promise<ChangeStepResult<"run">>
}

/**
 * The method on `h` of each kind of ensure, which differ only in their options. Tries a set `want` first, so an empty
 * `new Set()` is a set of strings, not of `unknown`.
 */
interface EnsureMethod<K extends EnsureKind> {
  (name: string, options: EnsureOptionsByKind<SetWant>[K]): Promise<ChangeStepResult<K>>
  <T extends WantOf<T>>(name: string, options: EnsureOptionsByKind<T>[K]): Promise<ChangeStepResult<K>>
}

/** Each kind of ensure's options, by its kind. `T` is the type of `want`. */
interface EnsureOptionsByKind<T extends WantOf<T>> {
  ensure: EnsureOptions<T>
  manual: ManualOptions<T>
}

/** The kinds of step that are an ensure: the step kind itself, and the steps built on it. */
type EnsureKind = keyof EnsureOptionsByKind<never>

/**
 * Builds the `Host` passed to a host's function, and keeps the run's failure on the host's record through
 * `sessionRecorder`, where the script can't see it. Every method goes through the script boundary, which is the only
 * code that throws.
 */
export const createHost = (cliContext: CliContext, hostSetup: HostSetup): Host => {
  const { meta, facts, sessionRecorder } = hostSetup
  const scriptBoundary = createScriptBoundary(sessionRecorder)
  const log = createLog(sessionRecorder, scriptBoundary)
  const callStep = createCallStep(cliContext, hostSetup, scriptBoundary)

  const host: Host = {
    meta,
    facts,
    log,
    // Pass `cmd` as the step name, because `h.read` and `h.inspect` take no name.
    read: async (cmd, options) =>
      callStep({ name: cmd, kind: "read", options, optionsSchema: toolOptionsSchema }, handleRead),
    inspect: async (cmd, options) =>
      callStep({ name: cmd, kind: "inspect", options, optionsSchema: toolOptionsSchema }, handleInspect),
    file: async (path, content, options) =>
      callStep({ name: path, kind: "file", options, optionsSchema: fileOptionsSchema }, async (ctx, validOptions) =>
        handleFile(ctx, path, content, validOptions),
      ),
    link: async (path, target, options) =>
      callStep({ name: path, kind: "link", options, optionsSchema: linkOptionsSchema }, async (ctx, validOptions) =>
        handleLink(ctx, path, target, validOptions),
      ),
    dir: async (path, options) =>
      callStep({ name: path, kind: "dir", options, optionsSchema: dirOptionsSchema }, async (ctx, validOptions) =>
        handleDir(ctx, path, validOptions),
      ),
    ensure: async <T extends WantOf<T>>(stepName: string, options: EnsureOptions<T>) =>
      callStep({ name: stepName, kind: "ensure", options, optionsSchema: ensureOptionsSchema }, handleEnsure),
    manual: async <T extends WantOf<T>>(stepName: string, options: ManualOptions<T>) =>
      callStep({ name: stepName, kind: "manual", options, optionsSchema: manualOptionsSchema }, handleManual),
    run: async (stepName, options) =>
      callStep({ name: stepName, kind: "run", options, optionsSchema: runOptionsSchema }, handleRun),
  }

  return host
}
