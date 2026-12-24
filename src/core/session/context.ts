import type { HostFacts } from "#core/hosts/prepare/host-details/facts.ts"
import type { HostMeta } from "#core/hosts/prepare/host-meta.ts"
import type { StepRecord } from "#core/recorder/records/step.ts"
import type { SessionRecorder, StepRecorderOf } from "#core/recorder/session-recorder.ts"
import type { SavedStateManager } from "#core/saved-state.ts"
import type { PathAttributeClaim } from "#core/session/handlers/shared/filesystem/attributes/claims.ts"
import type { ChangeTools, ReadTools } from "#core/session/handlers/tools.ts"
import type { StepKind } from "#core/session/step.ts"
import type { Terminal } from "#core/terminal.ts"
import type { Shell } from "#core/transport/shell.ts"
import type { Mode } from "#mode.ts"

/**
 * What a step's handler is given, from the widest scope to the narrowest: what every host of the run shares, what every
 * step on the host shares, and what's built for the step. `K` keeps a step's kind in its type, so a script can't give a
 * run's result to `needs`.
 */
export interface HandlerContext<K extends StepKind = StepKind> {
  cli: CliContext
  host: HostContext
  step: StepContext<K>
}

/** What the command line gives every host of a run. */
export interface CliContext {
  /** Whether the run only reads the host, or changes it too. */
  mode: Mode
  /** The control machine's terminal, which a step borrows to prompt a person to do its work. */
  terminal: Terminal
  /** Shows the CLI's user which step is running, from its record, as the step starts. */
  showRunningStep: (stepRecord: StepRecord) => void
}

/** What every step on a host shares, built once for its session. */
export interface HostContext {
  /** What preparation read from the host, like the SSH user's home directory. */
  facts: HostFacts
  /**
   * The host's saved state, which says whether a step's change is still open, and which a follow-up opens its own
   * change in and records itself on.
   */
  savedStateManager: SavedStateManager
  stepHistory: StepHistory
}

/** What's been noted about the host's steps so far, which a later step checks. */
interface StepHistory {
  /**
   * The names of the change steps that changed in this pass. A result's `changed` is the script's value instead, which
   * a change still open from an earlier apply also makes true.
   */
  changedNames: Set<string>
  /** The names of the runs in `changedNames` that run on every pass, so a run that follows only them does too. */
  ranAlwaysNames: Set<string>
  /**
   * The claims steps made on each path's attributes, by its resolved path, so two steps can't set one differently. A
   * file's and a directory's are under their own path, and a link's `targetAttributes` are under its target.
   */
  pathAttributeClaims: Map<string, PathAttributeClaim[]>
}

/** What's built for each step, from its name, its kind, and its options. */
interface StepContext<K extends StepKind = StepKind> {
  name: string
  kind: K
  shell: Shell
  tools: StepTools
  /** What the step's code records through. Only a converge step's can record checks, and only a run's an output. */
  recorder: StepRecorderOf<K>
}

/** The tools a step's functions are given, which run their commands on the step's own shells. */
interface StepTools {
  /** Given to a check function. */
  readTools: ReadTools
  /** Given to a fix or run function. */
  changeTools: ChangeTools
}

/** What preparation sets up for a host's session, before its script runs. */
export interface HostSetup {
  meta: HostMeta
  facts: HostFacts
  /** The host's saved state, read when it was prepared. */
  savedStateManager: SavedStateManager
  sessionRecorder: SessionRecorder
}
