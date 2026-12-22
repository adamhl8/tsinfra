import { isDeepEqual } from "remeda"
import type { AllUnionFields, IsNever, UndefinedOnPartial } from "type-fest"

import type { HostOptions } from "#core/hosts/host.ts"
import type { RecordableStepOptions } from "#core/recorder/records/step/options.ts"
import type { ToolOptions } from "#core/session/handlers/shared/tool-call.ts"

/** Every option a record can hold, whether a host, a step, or a tool call set it. */
type RecordableOptions = AllUnionFields<HostOptions | RecordableStepOptions | ToolOptions>

const NO_VARIABLES: Record<string, string> = {}
const NO_PATH_ENTRIES: string[] = []

/**
 * The defaults of the options a record holds, so a record leaves out any option still at its default. Each schema
 * declares its own defaults, and the tests that record a step with no options catch any default that differs. Check it
 * against `RecordableOptions`, so an option added, removed, or retyped there fails to compile here. Leave out
 * `validate` and `input`, because they have no default.
 */
const OPTION_DEFAULTS = {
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
 * What the record holds in place of each option it never holds as validated, like `input`, which may be a secret, and
 * can be large. Any other option is recorded as validated.
 */
export const OPTION_STAND_INS = { input: "<content>" } as const satisfies {
  [K in keyof RecordableOptions]?: string
}

/** The options `T` as the recorder takes them. Each can be unset, and the recorder leaves out what's unset. */
export type OptionsToRecord<T> = UndefinedOnPartial<T>

/** The options `T` as a record holds them: each one as validated, or its stand-in. */
export type OptionsRecord<T> = {
  [K in keyof T]: K extends keyof typeof OPTION_STAND_INS ? (typeof OPTION_STAND_INS)[K] : T[K]
}

// Look each default and stand-in up by an option's name, because most options have neither.
const DEFAULT_BY_NAME = new Map<string, unknown>(Object.entries(OPTION_DEFAULTS))
const STAND_IN_BY_NAME = new Map<string, string>(Object.entries(OPTION_STAND_INS))

/** Returns the record of `options`: each one that's set and not at its default, as validated or as its stand-in. */
export const toOptionsRecord = <T extends object>(options: OptionsToRecord<T>): OptionsRecord<T> => {
  const setEntries = Object.entries(options).filter(
    ([name, value]) => value !== undefined && !isDeepEqual(value, DEFAULT_BY_NAME.get(name)),
  )
  const recordedEntries = setEntries.map(([name, value]): [string, unknown] => [
    name,
    STAND_IN_BY_NAME.get(name) ?? value,
  ])
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion - `Object.fromEntries` loses the keys' types, and each entry is still one of `T`'s, as validated or as its stand-in
  return Object.fromEntries(recordedEntries) as OptionsRecord<T>
}

/** The recorded options of anything that sets some, like a host, a step, or a tool call. */
export type AnyOptionsRecord = OptionsRecord<RecordableOptions>

/** The part of an option's recorded value that holds entries, or `never` for an option with none, like a list. */
type RecordedEntries<K extends keyof AnyOptionsRecord> = Exclude<Extract<AnyOptionsRecord[K], object>, unknown[]>

/** The options whose entries tsinfra names, because their keys are literal, not an index signature's. */
type TsinfraEntryOptionName = {
  [K in keyof AnyOptionsRecord]-?: IsNever<RecordedEntries<K>> extends true
    ? never
    : string extends keyof RecordedEntries<K>
      ? never
      : K
}[keyof AnyOptionsRecord]

/**
 * The options whose entries tsinfra names, like a wait's `timeout` or `sudo`'s `password`. The script names any other
 * option's entries, like the variables of `env`. Check it against `AnyOptionsRecord`, so an option whose entries
 * tsinfra names fails to compile until it's here.
 */
export const TSINFRA_ENTRY_OPTIONS = { sudo: true, verify: true, autoVerify: true } as const satisfies Record<
  TsinfraEntryOptionName,
  true
>
