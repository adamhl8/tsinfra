import { headingElement, optionEntriesElement, optionNameElement } from "#report/format/elements/labels.ts"
import { optionValueLineElements } from "#report/format/elements/values.ts"
import { layoutRowsInOwnColumn } from "#report/format/layout.ts"
import type { AlignedRow } from "#report/format/rows.ts"
import {
  formatAlignedRow,
  formatHeadingRow,
  formatKeyHeadingRow,
  formatKeyRow,
  formatLabelHeadingRow,
} from "#report/format/rows.ts"
import type { Option, OptionNamedBy } from "#report/host-block.ts"

/** Reports whether any of `options`, or any of their entries, kept a value through the filter. */
const hasValues = (options: Option[]): boolean =>
  options.some(({ value, entries }) => value !== undefined || hasValues(entries))

/** Formats the options line, like `options: env { URL, PORT }, secretEnv { TOKEN }`. */
const formatOptionsLine = (options: Option[]): string => {
  const optionsLineParts = options.map(({ name, namedBy, entries }) => {
    const nameElement = optionNameElement(name, namedBy)
    if (entries.length === 0) return nameElement

    const entryNames = entries.map((entry) => optionNameElement(entry.name, entry.namedBy))
    return `${nameElement} ${optionEntriesElement(entryNames)}`
  })
  return `${headingElement("options")} ${optionsLineParts.join(", ")}`
}

/** How to format an option's row, or an entry's: one with a value, or one with other rows under it. */
interface OptionRowFormats {
  value: (name: string, valueLines: string[]) => AlignedRow
  heading: (name: string, nestedRows: AlignedRow[]) => AlignedRow
}

// Label a name tsinfra chose like the report's own labels, and one the script chose like a key of its values.
const OPTION_ROW_FORMATS: Record<OptionNamedBy, OptionRowFormats> = {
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
const formatOptionRows = (options: Option[]): AlignedRow[] =>
  options.map(({ name, namedBy, value, entries }) => {
    const rowFormats = OPTION_ROW_FORMATS[namedBy]
    return value === undefined
      ? rowFormats.heading(name, formatOptionRows(entries))
      : rowFormats.value(name, optionValueLineElements(value.value))
  })

/**
 * Formats the options as their rows: a block with each value when the values show, or one line naming the options when
 * they don't. Returns no rows for no options.
 */
export const formatOptions = (options: Option[]): string[] => {
  if (options.length === 0) return []
  if (!hasValues(options)) return [formatOptionsLine(options)]
  return layoutRowsInOwnColumn([formatHeadingRow("options", formatOptionRows(options))])
}
