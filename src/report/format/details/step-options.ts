import type { AlignedRow } from "#report/format/details/shared/aligned-row.ts"
import {
  formatAlignedRow,
  formatHeadingRow,
  formatKeyHeadingRow,
  formatKeyRow,
  formatLabelHeadingRow,
} from "#report/format/details/shared/aligned-row.ts"
import { headingElement, stepOptionEntriesElement, stepOptionNameElement } from "#report/format/elements/labels.ts"
import { stepOptionValueLineElements } from "#report/format/elements/values.ts"
import { layoutRowsInOwnColumn } from "#report/format/layout.ts"
import type { StepOptionNamedBy, StepOption } from "#report/host-block.ts"

/** Reports whether any of `options`, or any of their entries, kept a value through the filter. */
const hasValues = (options: StepOption[]): boolean =>
  options.some(({ value, entries }) => value !== undefined || hasValues(entries))

/** Formats the options line, like `options: env { URL, PORT }, secretEnv { TOKEN }`. */
const formatOptionsLine = (options: StepOption[]): string => {
  const optionsLineParts = options.map(({ name, namedBy, entries }) => {
    const nameElement = stepOptionNameElement(name, namedBy)
    if (entries.length === 0) return nameElement

    const entryNames = entries.map((entry) => stepOptionNameElement(entry.name, entry.namedBy))
    return `${nameElement} ${stepOptionEntriesElement(entryNames)}`
  })
  return `${headingElement("options")} ${optionsLineParts.join(", ")}`
}

/** How to format an option's row, or an entry's: one with a value, or one with other rows under it. */
interface StepOptionRowFormats {
  value: (name: string, valueLines: string[]) => AlignedRow
  heading: (name: string, nestedRows: AlignedRow[]) => AlignedRow
}

// Label a name tsinfra chose like the report's own labels, and one the script chose like a key of its values.
const STEP_OPTION_ROW_FORMATS: Record<StepOptionNamedBy, StepOptionRowFormats> = {
  tsinfra: { value: formatAlignedRow, heading: formatLabelHeadingRow },
  script: {
    value: formatKeyRow,
    heading: (key, nestedRows) => formatKeyHeadingRow(key, { kind: "aligned", rows: nestedRows }),
  },
}

/**
 * Formats options as rows: each as `name: value`, or as `name:` with its entries under it, labeled by who chose the
 * name. An option whose value the filter left out has no entries, so it shows as its name alone.
 */
const formatOptionRows = (options: StepOption[]): AlignedRow[] =>
  options.map(({ name, namedBy, value, entries }) => {
    const rowFormats = STEP_OPTION_ROW_FORMATS[namedBy]
    return value === undefined
      ? rowFormats.heading(name, formatOptionRows(entries))
      : rowFormats.value(name, stepOptionValueLineElements(value.value))
  })

/**
 * Formats the options as their rows: a block with each value when the values show, or one line naming the options when
 * they don't.
 */
export const formatStepOptions = (options: StepOption[]): string[] =>
  hasValues(options)
    ? layoutRowsInOwnColumn([formatHeadingRow("options", formatOptionRows(options))])
    : [formatOptionsLine(options)]
