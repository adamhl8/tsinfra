import type { ConvergePhase } from "#core/session/handlers/shared/converge.ts"
import type { StepOptionNamedBy } from "#report/host-block.ts"
import { styleItalic, styleMuted, styleValue } from "#styles.ts"

/** Formats a row's label with its colon, like `got:`, muted so the value after it stands out. */
export const labelElement = (name: string): string => styleMuted(`${name}:`)

/** The name of a heading over rows, like `options`. */
export type HeadingName = "options" | "commands" | "output"

/** Styles `text` as a heading with its colon, muted and italic so it reads as tsinfra's, not a row's. */
const applyHeadingStyle = (text: string): string => styleItalic(styleMuted(`${text}:`))

/** Formats a heading over the rows under it, like `commands:`. */
export const headingElement = (name: HeadingName): string => applyHeadingStyle(name)

/** Formats the heading over a converge step's phase, like `verify:`. A phase's name is already the API's word for it. */
export const convergePhaseHeadingElement = (phase: ConvergePhase): string => applyHeadingStyle(phase)

/** Formats the heading over one of several verify attempts, like `attempt 2:`. */
export const verifyAttemptHeadingElement = (number: number): string => applyHeadingStyle(`attempt ${number}`)

// The style of an option's name, or an entry's, by who chose it, so the script's names look like its other values.
const STEP_OPTION_NAME_STYLES: Record<StepOptionNamedBy, (name: string) => string> = {
  tsinfra: styleMuted,
  script: styleValue,
}

/** Formats an option's name, or an entry's, on the options line, like `env` or `URL`. */
export const stepOptionNameElement = (name: string, namedBy: StepOptionNamedBy): string =>
  STEP_OPTION_NAME_STYLES[namedBy](name)

/**
 * Formats the formatted names of an option's entries in braces, like `{ URL, PORT }`. Uses braces, because a colon
 * would nest under `options:`, and the braces keep one option's entries apart from the next option's.
 */
export const stepOptionEntriesElement = (entryNames: string[]): string =>
  `${styleMuted("{")} ${entryNames.join(", ")} ${styleMuted("}")}`
