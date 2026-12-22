import type { ValueOf } from "type-fest"

import type { AnyOptionsRecord } from "#core/recorder/records/options.ts"
import { TSINFRA_ENTRY_OPTIONS } from "#core/recorder/records/options.ts"
import type { Option, OptionNamedBy, OptionValue } from "#report/host-block.ts"
import type { Verbosity } from "#report/verbosity.ts"

// Name the options at level 2, with the commands, because they say how the work was done, not what changed.
export const OPTIONS_LEVEL: Verbosity = 2
// Show their values from level 3, because the values are detail about how it was done.
const OPTION_VALUES_LEVEL: Verbosity = 3

type OptionsRecordValue = NonNullable<ValueOf<AnyOptionsRecord>>

/** Returns an option, or an entry of one, with a flag, a duration, a text, or a list as its value. */
const toValueOption = (name: string, namedBy: OptionNamedBy, value: OptionValue["value"]): Option => ({
  name,
  namedBy,
  value: { value, from: OPTION_VALUES_LEVEL },
  entries: [],
  from: OPTIONS_LEVEL,
})

/**
 * Returns an option as a node: a flag, a duration, a text, or a list as its value, or the parts of a record, like
 * `env`'s variables or a wait's `timeout`, as an entry each.
 */
const toOption = (name: string, value: OptionsRecordValue): Option => {
  if (typeof value !== "object" || Array.isArray(value)) return toValueOption(name, "tsinfra", value)

  const entriesNamedBy = Object.hasOwn(TSINFRA_ENTRY_OPTIONS, name) ? "tsinfra" : "script"
  const optionEntries = Object.entries<OptionValue["value"]>(value).map(([entryName, entryValue]) =>
    toValueOption(entryName, entriesNamedBy, entryValue),
  )
  return { name, namedBy: "tsinfra", value: undefined, entries: optionEntries, from: OPTIONS_LEVEL }
}

/** Returns recorded options as nodes, in the order they were recorded. */
export const toOptions = (optionsRecord: AnyOptionsRecord): Option[] =>
  Object.entries(optionsRecord).map(([name, value]) => toOption(name, value))
