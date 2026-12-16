import { Buffer } from "node:buffer"

import { unique } from "remeda"

import type { StoredDefaults, StoredDict, StoredValue } from "#integrations/macos/defaults/read.ts"
import { getOwnValue } from "#integrations/utils.ts"

/**
 * The defaults to set, given as `{ domain: { key: value } }`. The ones under `currentHost` are what `defaults
 * -currentHost` reads, because they belong to this Mac's hardware.
 */
export interface PlainDefaults extends DomainDefaults {
  currentHost?: DomainDefaults
}

/** The defaults to set in one host scope, by domain and key. */
export type DomainDefaults = Record<string, Record<string, DefaultsValue>>

/**
 * What to set a defaults key to. A dict merges into the stored one at every level, `null` removes the key, and
 * everything else replaces what's stored.
 */
export type DefaultsValue = DefaultsScalar | DefaultsItem[] | DefaultsDict | null

/** A dict to merge into the stored one. */
export interface DefaultsDict {
  [key: string]: DefaultsValue
}

/** A value inside an array. It can't be `null`, because an array is replaced whole. */
export type DefaultsItem = DefaultsScalar | DefaultsItem[] | DefaultsItemDict

interface DefaultsItemDict {
  [key: string]: DefaultsItem
}

type DefaultsScalar = boolean | number | string | DefaultsData

declare const dataBrand: unique symbol

/** Binary data as base64, made with `data`. */
export interface DefaultsData {
  readonly $data: string
  readonly [dataBrand]: true
}

/**
 * Values by domain, split by the host scope `CFPreferences` keeps them under: any host, or this Mac's current host,
 * which `defaults -currentHost` reads.
 */
export interface ScopedDomains<T> {
  anyHost: Record<string, T>
  currentHost: Record<string, T>
}

/** A domain the read script reads, with the name of every key either host scope declares for it. */
export interface ReadRequest {
  domain: string
  keyNames: string[]
  /** Whether `currentHost` declares the domain, which a sandboxed app's domain can't have. */
  hasCurrentHostKeys: boolean
}

const WHITESPACE = /\s/gv

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

// Tell data apart the way the read script encodes it: a dict with only a `$data` string.
const isData = (value: unknown) =>
  isPlainObject(value) && Object.keys(value).length === 1 && typeof value["$data"] === "string"

// Keep this in step with `isDict` in the write script, which merges the same dicts this narrows.
const isDict = (value: DefaultsValue): value is DefaultsDict => isPlainObject(value) && !isData(value)

const isStoredDict = (value: StoredValue): value is StoredDict => isPlainObject(value) && !isData(value)

/**
 * Marks `base64` as binary data, so it's written as data rather than as a string or a dict. Drops whitespace, because
 * `defaults export` wraps data across lines. Throws on anything that isn't canonical base64, because the write script
 * would turn it into nothing and leave the key unset.
 */
export const data = (base64: string): DefaultsData => {
  const compactBase64 = base64.replaceAll(WHITESPACE, "")
  const isCanonical = Buffer.from(compactBase64, "base64").toString("base64") === compactBase64
  if (!isCanonical) throw new Error(`Invalid base64 data '${base64}'`)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion - the brand exists only in the type
  return { $data: compactBase64 } as DefaultsData
}

/** Splits `settings` by host scope. */
export const toScopedDomains = (settings: PlainDefaults): ScopedDomains<Record<string, DefaultsValue>> => {
  const { currentHost = {}, ...anyHost } = settings
  return { anyHost, currentHost }
}

/** Returns what the read script reads: each domain in either host scope, with the keys both scopes declare for it. */
export const toReadRequests = (settings: PlainDefaults): ReadRequest[] => {
  const { anyHost, currentHost } = toScopedDomains(settings)
  const domains = unique([...Object.keys(anyHost), ...Object.keys(currentHost)])
  return domains.map((domain) => {
    const anyHostValues = getOwnValue(anyHost, domain) ?? {}
    const currentHostValues = getOwnValue(currentHost, domain)
    const keyNames = unique([...Object.keys(anyHostValues), ...Object.keys(currentHostValues ?? {})])
    return { domain, keyNames, hasCurrentHostKeys: currentHostValues !== undefined }
  })
}

// Keep only a wanted dict's keys, because a dict merges and its unlisted entries aren't managed.
const toCurrentDict = (wanted: DefaultsDict, stored: StoredDict): DefaultsDict => {
  const entries = Object.entries(wanted).flatMap(([key, value]): [string, DefaultsValue][] => {
    const storedValue = getOwnValue(stored, key)
    // oxlint-disable-next-line unicorn/no-null - a removal is wanted as `null`, so an unset key is reported as one
    if (value === null) return [[key, storedValue ?? null]]
    const isMergedDict = isDict(value) && (storedValue === undefined || isStoredDict(storedValue))
    if (!isMergedDict) return storedValue === undefined ? [] : [[key, storedValue]]

    const currentDict = toCurrentDict(value, storedValue ?? {})
    // Report an unset dict only for its removals, because they're already done.
    const hasEntries = Object.keys(currentDict).length > 0
    return storedValue !== undefined || hasEntries ? [[key, currentDict]] : []
  })
  return Object.fromEntries(entries)
}

const toCurrentDomains = (wanted: DomainDefaults, storedDomains: Record<string, StoredDict>): DomainDefaults =>
  Object.fromEntries(
    Object.entries(wanted).map(([domain, values]) => [
      domain,
      toCurrentDict(values, getOwnValue(storedDomains, domain) ?? {}),
    ]),
  )

/**
 * Returns what the check reports, in the shape of `settings`: each set key's stored value, with a stored dict narrowed
 * to the wanted dict's keys, and `null` for an unset key that's wanted removed.
 */
export const toCurrentDefaults = (settings: PlainDefaults, stored: StoredDefaults): PlainDefaults => {
  const { anyHost, currentHost } = toScopedDomains(settings)
  const currentAnyHost = toCurrentDomains(anyHost, stored.anyHost)
  if (settings.currentHost === undefined) return currentAnyHost
  return { ...currentAnyHost, currentHost: toCurrentDomains(currentHost, stored.currentHost) }
}
