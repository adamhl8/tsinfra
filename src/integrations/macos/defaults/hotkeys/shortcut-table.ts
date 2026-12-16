import { scope, type } from "arktype"
import { prop, sortBy, toCamelCase } from "remeda"

/** One of Apple's shortcut tables: the System Settings labels of the hotkeys, nested by section, with their IDs. */
export type ShortcutTable = TableElement[]

/** A section or a hotkey in a shortcut table. Its ID fields keep Apple's misspelling of "symbolic". */
interface TableElement {
  name?: string
  sybmolichotkey?: number
  slow_sybmolichotkey?: number
  prefs_sybmolichotkey?: number
  elements?: TableElement[]
}

const tableScope = scope({
  element: {
    "name?": "string",
    "sybmolichotkey?": "number",
    "slow_sybmolichotkey?": "number",
    "prefs_sybmolichotkey?": "number",
    "elements?": "element[]",
  },
  table: "element[]",
}).export()

const shortcutTableSchema = type("string.json.parse").to(tableScope.table)

/**
 * Parses a shortcut table that `plutil` converted to JSON. It returns `ShortcutTable` rather than the schema's own
 * type, because the schema's cycle can't go in a `.d.ts`.
 */
export const parseShortcutTable = (json: string): ShortcutTable => shortcutTableSchema.assert(json)

// The ID fields of a hotkey's versions, with the suffix each adds to its name, because they share one label.
const VERSIONS = [
  { field: "sybmolichotkey", suffix: "" },
  { field: "slow_sybmolichotkey", suffix: "Slow" },
  { field: "prefs_sybmolichotkey", suffix: "Prefs" },
] as const

// Runs of anything but letters and digits, like the `/` in "Show/Hide", which split a label into words.
const NON_WORD = /[^\p{L}\p{N}]+/gv

const flattenElements = (table: ShortcutTable): TableElement[] =>
  table.flatMap((element) => [element, ...flattenElements(element.elements ?? [])])

const toNamedIds = (element: TableElement) => {
  // Drop the `DO_NOT_LOCALIZE: ` prefix that Apple puts on every label.
  const words = (element.name ?? "").replace("DO_NOT_LOCALIZE: ", "").replaceAll(NON_WORD, " ")
  const name = toCamelCase(words)
  return VERSIONS.flatMap(({ field, suffix }) => {
    const id = element[field]
    return id === undefined ? [] : [{ name: `${name}${suffix}`, id }]
  })
}

/** Returns the ID of every hotkey in `table` by a name made from its label, in ID order. Throws when two share a name. */
export const toHotkeyIds = (table: ShortcutTable): Record<string, string> => {
  const namedIds = flattenElements(table).flatMap(toNamedIds)

  const hotkeyIds = new Map<string, string>()
  for (const { name, id } of sortBy(namedIds, prop("id"))) {
    const sameNameId = hotkeyIds.get(name)
    if (sameNameId !== undefined) throw new Error(`Hotkeys ${sameNameId} and ${id} are both named '${name}'`)
    hotkeyIds.set(name, String(id))
  }
  return Object.fromEntries(hotkeyIds)
}
