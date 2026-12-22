import { entries } from "remeda"
import type { ValueOf } from "type-fest"

import type { StepRecord } from "#core/recorder/records/step.ts"
import type { StepOptionsRecord } from "#core/recorder/records/step/options.ts"
import { TSINFRA_ENTRY_OPTIONS } from "#core/recorder/records/step/options.ts"
import type { Detail, StepOptionNamedBy, StepOption, StepOptionValue } from "#report/host-block.ts"
import type { Verbosity } from "#report/verbosity.ts"

// Name the options at level 2, with the commands, because they say how the step ran, not what it changed.
const OPTIONS_LEVEL: Verbosity = 2
// Show their values from level 3, because the values are detail about how it ran.
const OPTION_VALUES_LEVEL: Verbosity = 3

type OptionsRecordValue = NonNullable<ValueOf<StepOptionsRecord>>

/** Returns an option, or an entry of one, with a flag, a duration, a text, or a list as its value. */
const toValueStepOption = (name: string, namedBy: StepOptionNamedBy, value: StepOptionValue["value"]): StepOption => ({
  name,
  namedBy,
  value: { value, from: OPTION_VALUES_LEVEL },
  entries: [],
})

/**
 * Returns an option as a node: a flag, a duration, a text, or a list as its value, or the parts of a record, like
 * `env`'s variables or a wait's `timeout`, as an entry each.
 */
const toStepOption = (name: string, value: OptionsRecordValue): StepOption => {
  if (typeof value !== "object" || Array.isArray(value)) return toValueStepOption(name, "tsinfra", value)

  const entriesNamedBy = Object.hasOwn(TSINFRA_ENTRY_OPTIONS, name) ? "tsinfra" : "script"
  const optionEntries = entries(value).map(([entryName, entryValue]) =>
    toValueStepOption(entryName, entriesNamedBy, entryValue),
  )
  return { name, namedBy: "tsinfra", value: undefined, entries: optionEntries }
}

/** Returns the recorded options of a step or a tool call as nodes, in the order they were recorded. */
export const toStepOptions = (optionsRecord: StepOptionsRecord): StepOption[] =>
  Object.entries(optionsRecord).map(([name, value]) => toStepOption(name, value))

/** Returns the options the step set that the report shows, as one detail, or none when it set none. */
export const toStepOptionsDetails = (stepRecord: StepRecord): Detail[] => {
  const stepOptions = toStepOptions(stepRecord.options)
  return stepOptions.length > 0 ? [{ kind: "stepOptions", stepOptions, from: OPTIONS_LEVEL }] : []
}
