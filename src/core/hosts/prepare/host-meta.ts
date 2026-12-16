import type { HostOptions } from "#core/hosts/host.ts"
import type { HomeDirectory } from "#core/hosts/prepare/host-details/facts/home.ts"
import { toTsinfraDirectory } from "#core/hosts/prepare/tsinfra-directory.ts"

/**
 * What a host's function is given about the host besides its steps, known before the script runs. `O` is the type of
 * the host's options, which its fields' types are derived from.
 */
export interface HostMeta<O extends HostOptions = HostOptions> {
  /** The host script's name, like `"sonarr"`. */
  readonly name: string
  /**
   * The directory tsinfra keeps its files in on the host, like `"/home/alice/.tsinfra"`. tsinfra's own are `askpass.sh`
   * and `state/`. Anything else, like an integration's helper, goes in a folder of its own, like `brew/`.
   */
  readonly tsinfraDirectory: string
  /**
   * The password tsinfra gives the host's sudo, from `host()` or the prompt, for a program that runs sudo itself. It's
   * undefined when the host has no password. Pass it to a command through `secretEnv`. `console.log(h.meta)` shows it
   * as `[Getter]`, and spreads and `JSON.stringify` leave it out.
   */
  readonly sudoPassword: SudoPassword<O["sudo"]>
}

/**
 * Gives the type of `sudoPassword` for a host's `sudo` option. `true` stays `string | undefined`, because a host with
 * passwordless sudo gets no prompt and so has no password.
 */
type SudoPassword<S extends HostOptions["sudo"]> = S extends { password: string }
  ? string
  : S extends true
    ? string | undefined
    : undefined

/** Returns a frozen `HostMeta` whose `sudoPassword` stays out of logs, spreads, and JSON. */
export const createHostMeta = (name: string, home: HomeDirectory, sudoPassword: string | undefined): HostMeta => {
  // Make `sudoPassword` a getter because Bun's `console.log` prints a getter as `[Getter]` and never calls it.
  // Make it non-enumerable because a spread or `JSON.stringify` still calls an enumerable getter.
  const meta: HostMeta = {
    name,
    tsinfraDirectory: toTsinfraDirectory(home),
    get sudoPassword() {
      return sudoPassword
    },
  }
  Object.defineProperty(meta, "sudoPassword", { enumerable: false })
  return Object.freeze(meta)
}
