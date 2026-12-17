import type { ChangeStepResult, Host, Platform, ReadTools, StepNeeds } from "#index.ts"
import { toEtcHosts } from "#integrations/hostname/etc-hosts.ts"
import { getOwnValue } from "#integrations/utils.ts"

/** The options `hostname` takes. */
export interface HostnameOptions {
  /**
   * The name people see, like `Alice's Laptop`, which macOS calls the computer name and Linux the pretty hostname. It's
   * left alone when omitted.
   */
  displayName?: string
  /** The steps the plan waits for before it checks the names. */
  needs?: StepNeeds
}

/** How one platform keeps the host's names. */
interface PlatformNames {
  /** The names `name` sets, by the key the platform's tool takes. */
  nameKeys: readonly string[]
  /** The name `displayName` sets. */
  displayNameKey: string
  /** Whether the host always resolves its own name, so nothing has to map it to an address. */
  alwaysResolvesOwnName: boolean
  /** Reads the name `key`, or returns undefined when it isn't set. */
  readName: (tools: ReadTools, key: string) => Promise<string | undefined>
  /** Returns the command that sets the name `key` to `$VALUE`. */
  toWriteCommand: (key: string) => string
}

// A name that's one DNS label: letters, digits, and hyphens, up to 63 characters, not starting or ending with a hyphen.
// macOS's `LocalHostName` takes nothing else.
const NAME_PATTERN = /^[\da-z](?:[\d\-a-z]{0,61}[\da-z])?$/iv

/** Throws when `name` isn't one DNS label, or `displayName` is empty, so a script stops before the first step. */
const assertNames = (name: string, displayName: string | undefined) => {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(
      `'hostname' takes a name of letters, digits, and hyphens, up to 63 characters, that doesn't start or end with a hyphen, but got '${name}'`,
    )
  }
  // Refuse an empty `displayName`, because Linux reads an empty pretty name as unset, so the step would never match.
  if (displayName === "") throw new Error("'hostname' takes a 'displayName' that isn't empty")
}

const PLATFORM_NAMES: Record<Platform, PlatformNames> = {
  darwin: {
    nameKeys: ["HostName", "LocalHostName"],
    displayNameKey: "ComputerName",
    // macOS resolves its own names through Bonjour.
    alwaysResolvesOwnName: true,
    readName: async ({ inspect }, key) => {
      // `scutil --get` exits 1 for a name that isn't set.
      const { exitCode, stdout } = await inspect(`scutil --get ${key}`)
      return exitCode === 0 ? stdout : undefined
    },
    toWriteCommand: (key) => `sudo scutil --set ${key} "$VALUE"`,
  },
  linux: {
    nameKeys: ["static"],
    displayNameKey: "pretty",
    alwaysResolvesOwnName: false,
    readName: async ({ read }, key) => {
      // `hostnamectl` prints an empty line for a name that isn't set.
      const name = await read(`hostnamectl --${key} hostname`)
      return name === "" ? undefined : name
    },
    toWriteCommand: (key) => `sudo hostnamectl --${key} hostname "$VALUE"`,
  },
}

/** Maps `name` to an address in `/etc/hosts` when the host can't resolve it, because `sudo` warns on every command then. */
const ensureNameResolves = async (h: Host, name: string, namesResult: ChangeStepResult<"ensure">) =>
  h.ensure("Hostname resolves", {
    // Need the rename, because a host can resolve its new name by itself, like through systemd's `myhostname`.
    needs: [namesResult],
    want: true,
    check: async ({ inspect }) => {
      const { exitCode } = await inspect('getent hosts "$NAME"', { env: { NAME: name } })
      return exitCode === 0
    },
    fix: async ({ exec }) => {
      const etcHosts = await exec("cat /etc/hosts")
      // Write through `tee`, which changes the file in place.
      // Docker bind-mounts `/etc/hosts`, so a tool that replaces the file, like `sed -i`, fails there.
      await exec("sudo tee /etc/hosts", { input: toEtcHosts(etcHosts, name) })
    },
  })

/**
 * Sets the host's network name to `name`, and the name people see to `displayName` when it's given. On Linux, it also
 * maps `name` to 127.0.1.1 in `/etc/hosts` when the host can't resolve it.
 */
export const hostname = async (h: Host, name: string, options: HostnameOptions = {}) => {
  const { displayName, needs = [] } = options
  const { platform } = h.facts
  const platformNames = getOwnValue(PLATFORM_NAMES, platform)
  if (platformNames === undefined)
    throw new Error(`'hostname' needs a 'darwin' or 'linux' host, but this host is '${platform}'`)
  assertNames(name, displayName)

  const { nameKeys, displayNameKey, alwaysResolvesOwnName, readName, toWriteCommand } = platformNames
  const wanted: Record<string, string> = {}
  for (const key of nameKeys) wanted[key] = name
  if (displayName !== undefined) wanted[displayNameKey] = displayName

  const namesResult = await h.ensure("Hostname", {
    needs,
    want: wanted,
    check: async (tools) => {
      const currentNames: Record<string, string> = {}
      for (const key of Object.keys(wanted)) {
        // oxlint-disable-next-line no-await-in-loop - read one name at a time, so the record keeps its reads in order
        const currentName = await readName(tools, key)
        if (currentName !== undefined) currentNames[key] = currentName
      }
      return currentNames
    },
    fix: async ({ exec }, { unmet }) => {
      for (const [key, value] of Object.entries(unmet))
        // oxlint-disable-next-line no-await-in-loop - set one name at a time, so the record keeps its commands in order
        await exec(toWriteCommand(key), { env: { VALUE: value } })
    },
  })

  if (!alwaysResolvesOwnName) await ensureNameResolves(h, name, namesResult)
  return namesResult
}
