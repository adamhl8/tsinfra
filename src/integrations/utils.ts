import type { Host, Platform } from "#index.ts"

/**
 * Returns `record`'s own value for `key`, so a key like `constructor` doesn't find an inherited one. It copies the
 * helper in `src/utils.ts`, because an integration imports only what `index.ts` exports.
 */
export const getOwnValue = <V>(record: Readonly<Record<string, V>>, key: string): V | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined

/** Returns the lines of a command's output that match `pattern`, so a run shows only those. */
export const filterLines = (output: string, pattern: RegExp): string =>
  output
    .split("\n")
    .filter((line) => pattern.test(line))
    .join("\n")

/** The option of an integration that a script can call more than once on a host. */
export interface LabelOptions {
  /**
   * A name for this call, shown after the step's name in parentheses, like `macOS defaults (Dock)`. A second call in a
   * host script needs one, because the names of steps that can change the host must be unique.
   */
  label?: string
}

export const toLabeledName = (name: string, label: string | undefined): string => (label ? `${name} (${label})` : name)

/** Throws when the host isn't on `wantedPlatform`, naming the function, so a script stops before its first step. */
export const assertPlatform = (h: Host, wantedPlatform: Platform, functionName: string) => {
  const currentPlatform = h.facts.platform
  if (currentPlatform !== wantedPlatform)
    throw new Error(`'${functionName}' needs a '${wantedPlatform}' host, but this host is '${currentPlatform}'`)
}
