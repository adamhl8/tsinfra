import type { Host, Platform } from "#index.ts"

/**
 * Returns `record`'s own value for `key`, so a key like `constructor` doesn't find an inherited one. It copies the
 * helper in `src/utils.ts`, because an integration imports only what `index.ts` exports.
 */
export const getOwnValue = <V>(record: Readonly<Record<string, V>>, key: string): V | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined

/** Throws when the host isn't on `wantedPlatform`, naming the function, so a script stops before its first step. */
export const assertPlatform = (h: Host, wantedPlatform: Platform, functionName: string) => {
  const currentPlatform = h.facts.platform
  if (currentPlatform !== wantedPlatform)
    throw new Error(`'${functionName}' needs a '${wantedPlatform}' host, but this host is '${currentPlatform}'`)
}
