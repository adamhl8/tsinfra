import type { StoredDefaults, StoredDict } from "#integrations/macos/defaults/read.ts"
import type { PlainDefaults, ScopedDomains } from "#integrations/macos/defaults/value.ts"
import { toScopedDomains } from "#integrations/macos/defaults/value.ts"
import { getOwnValue } from "#integrations/utils.ts"

type HostScope = keyof ScopedDomains<unknown>

/** A key that's unset in the host scope it's declared in, but set in the other one. */
export interface MisplacedKey {
  domain: string
  key: string
  /** The host scope `settings` declares the key in. */
  scope: HostScope
}

interface ScopeRules {
  otherScope: HostScope
  /** The end of the message about a key declared in this scope. */
  message: string
}

const SCOPE_RULES: Record<HostScope, ScopeRules> = {
  anyHost: {
    otherScope: "currentHost",
    message: "is set only with -currentHost, so it probably belongs under currentHost",
  },
  currentHost: {
    otherScope: "anyHost",
    message: "is set only without -currentHost, so it probably doesn't belong under currentHost",
  },
}

const HOST_SCOPES = ["anyHost", "currentHost"] as const satisfies HostScope[]

const isStored = (storedDomains: Record<string, StoredDict>, domain: string, key: string) => {
  const storedDict = getOwnValue(storedDomains, domain) ?? {}
  return getOwnValue(storedDict, key) !== undefined
}

/**
 * Returns each key that's unset in the host scope `settings` declares it in but set in the other one, because that
 * usually means it's declared in the wrong scope. A key set in both scopes isn't one, because some settings live in
 * both.
 */
export const toMisplacedKeys = (settings: PlainDefaults, stored: StoredDefaults): MisplacedKey[] => {
  const scopedSettings = toScopedDomains(settings)
  return HOST_SCOPES.flatMap((scope) => {
    const storedHere = stored[scope]
    const storedElsewhere = stored[SCOPE_RULES[scope].otherScope]
    return Object.entries(scopedSettings[scope]).flatMap(([domain, values]) =>
      Object.keys(values)
        .filter((key) => !isStored(storedHere, domain, key) && isStored(storedElsewhere, domain, key))
        .map((key) => ({ domain, key, scope })),
    )
  })
}

/** Formats `misplacedKey` as a message that says which host scope it probably belongs in. */
export const formatMisplacedKey = (misplacedKey: MisplacedKey) => {
  const { domain, key, scope } = misplacedKey
  return `'${key}' in '${domain}' ${SCOPE_RULES[scope].message}`
}
