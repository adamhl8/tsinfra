import type { IsNever, UndefinedOnPartial } from "type-fest"

import type { ValidEnsureOptions } from "#core/session/handlers/ensure/options.ts"
import type { FileOptions } from "#core/session/handlers/file/options.ts"
import type { LinkOptions } from "#core/session/handlers/link/options.ts"
import type { ValidManualOptions } from "#core/session/handlers/manual/options.ts"
import type { InputOptions, MaskOptions } from "#core/session/handlers/shared/options/command.ts"
import type { StepShellOptions } from "#core/session/handlers/shared/options/step.ts"

const NO_VARIABLES: Record<string, string> = {}
const NO_PATH_ENTRIES: string[] = []

/**
 * The defaults of the options a step's or a tool call's record holds, so the recorder leaves out any option still at
 * its default. Each schema declares its own defaults, and the tests that record a step with no options catch any
 * default that differs. Check it against `RecordableOptions`, so an option added, removed, or retyped there fails to
 * compile here. Leave out `validate` and `input`, because they have no default.
 */
export const RECORDED_OPTION_DEFAULTS = {
  sudo: false,
  env: NO_VARIABLES,
  secretEnv: NO_VARIABLES,
  path: NO_PATH_ENTRIES,
  secret: false,
  overwrite: true,
  force: false,
  verify: true,
  autoVerify: false,
  maskOutput: false,
} satisfies Required<Omit<RecordableOptions, "validate" | "input">>

/**
 * Every option a step's or a tool call's record can hold, as the handler or the tool gives it: the shell options, then
 * the step's own options that the report shows. A tool call's are the ones `ToolOptions` names.
 */
interface RecordableOptions
  extends
    StepShellOptions,
    Pick<FileOptions, "secret" | "overwrite">,
    Pick<LinkOptions, "force">,
    Partial<Pick<ValidEnsureOptions, "verify">>,
    Partial<Pick<ValidManualOptions, "autoVerify">>,
    InputOptions,
    MaskOptions {
  /** `validate`'s command, which the handler builds from the function the script passed. */
  validate?: string
}

/**
 * What the record holds in place of each option it never holds as validated, like `input`, which may be a secret, and
 * can be large. Any other option is recorded as validated.
 */
export const RECORDED_STAND_INS = { input: "<content>" } as const satisfies {
  [K in keyof RecordableOptions]?: string
}

/** What `recordOptions` takes. Each option can be unset, and the recorder leaves out what's unset. */
export type StepOptionsToRecord = UndefinedOnPartial<RecordableOptions>

/** The options a step's record holds: each one as validated, or its stand-in. */
export type StepOptionsRecord = {
  [K in keyof RecordableOptions]: K extends keyof typeof RECORDED_STAND_INS
    ? (typeof RECORDED_STAND_INS)[K]
    : RecordableOptions[K]
}

/** The part of an option's recorded value that holds entries, or `never` for an option with none, like a list. */
type RecordedEntries<K extends keyof StepOptionsRecord> = Exclude<Extract<StepOptionsRecord[K], object>, unknown[]>

/** The options whose entries tsinfra names, because their keys are literal, not an index signature's. */
type TsinfraEntryOptionName = {
  [K in keyof StepOptionsRecord]-?: IsNever<RecordedEntries<K>> extends true
    ? never
    : string extends keyof RecordedEntries<K>
      ? never
      : K
}[keyof StepOptionsRecord]

/**
 * The options whose entries tsinfra names, like a wait's `timeout`. The script names any other option's entries, like
 * the variables of `env`. Check it against `StepOptionsRecord`, so an option whose entries tsinfra names fails to
 * compile until it's here.
 */
export const TSINFRA_ENTRY_OPTIONS = { verify: true, autoVerify: true } as const satisfies Record<
  TsinfraEntryOptionName,
  true
>
