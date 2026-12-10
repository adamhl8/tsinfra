import { isDeepEqual } from "remeda"

import type { StepOptionsRecord, StepOptionsToRecord } from "#core/recorder/records/step/options.ts"
import { RECORDED_OPTION_DEFAULTS, RECORDED_STAND_INS } from "#core/recorder/records/step/options.ts"

// Look each default and stand-in up by an option's name, because most options have neither.
const OPTION_DEFAULTS = new Map<string, unknown>(Object.entries(RECORDED_OPTION_DEFAULTS))
const OPTION_STAND_INS = new Map<string, string>(Object.entries(RECORDED_STAND_INS))

/**
 * Returns the options the record holds: each one that's set and not at its default, as validated or as its stand-in.
 * The record holds only what a step or a tool call set.
 */
export const toRecordedOptions = (options: StepOptionsToRecord): StepOptionsRecord => {
  const setEntries = Object.entries(options).filter(
    ([name, value]) => value !== undefined && !isDeepEqual(value, OPTION_DEFAULTS.get(name)),
  )
  const recordedEntries = setEntries.map(([name, value]): [string, unknown] => [
    name,
    OPTION_STAND_INS.get(name) ?? value,
  ])
  // Return the result unchecked, because `Object.fromEntries` loses the keys' types.
  // TypeScript accepts it as `StepOptionsRecord` only because every option is optional.
  // Each entry is still an option the record holds, as validated or as its stand-in.
  return Object.fromEntries(recordedEntries)
}
