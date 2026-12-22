import { type } from "arktype"

import type { Host } from "#core/session.ts"
import type { EnvOptions } from "#core/shared/env-options.ts"
import { envOptionsSchema } from "#core/shared/env-options.ts"

/** What a host script exports: the host's config, and the function that configures it. */
export interface HostDefinition {
  config: HostConfig
  fn: HostFunction
}

/** The function that configures a host. `O` is the type of the host's options, which narrows `h.meta`. */
export type HostFunction<O extends HostOptions = HostOptions> = (h: Host<O>) => Promise<void>

/** What a host is called, where its commands run, and how it runs them. `O` is the type of its options. */
export type HostConfig<O extends HostOptions = HostOptions> = HostIdentity & O

/** What a host is called, and where its commands run. */
interface HostIdentity {
  /**
   * The host's name, which the report shows and the command line picks it by. Its saved state is kept under it, so it
   * must be unique across host scripts. It has letters, digits, `.`, `_`, and `-`, and starts with a letter or a
   * digit.
   */
  name: string
  /** Where the host's commands run: `@local` for the control machine, or an ssh destination like `sonarr.lan`. */
  target: string
}

/** How a host runs its commands. */
export interface HostOptions extends HostSudoOptions, EnvOptions {}

/** The host's `sudo` option, which can hold a password, unlike a step's. */
interface HostSudoOptions {
  /**
   * Declares that the host's script uses sudo, so preparation makes sure sudo works before any host changes anything.
   * Set it even with passwordless sudo, and give `{ password }` only when the run can't prompt (see
   * `docs/transport.md`).
   */
  sudo?: HostSudo
}

/**
 * Declares the host's sudo with `true`, or with `{ password }` to also give tsinfra the password sudo asks for.
 * `false`, the default, means preparation doesn't check sudo.
 */
export type HostSudo = boolean | { password: string }

// Keep the name to characters a file name and the command line both take, because the saved state file is named by it.
const HOST_NAME_PATTERN = /^[0-9A-Za-z][\w\-.]*$/v

const hostNameSchema = type(HOST_NAME_PATTERN).describe(
  "a name of letters, digits, '.', '_', and '-', starting with a letter or a digit",
)

const hostIdentitySchema = type.declare<HostIdentity>().type({ name: hostNameSchema, target: "string" })

const hostSudoSchema = type("boolean").or(type({ password: "string > 0" }).onUndeclaredKey("reject"))

const hostSudoOptionsSchema = type.declare<HostSudoOptions>().type({ "sudo?": hostSudoSchema })

const hostOptionsSchema = type.declare<HostOptions>().type(hostSudoOptionsSchema.and(envOptionsSchema))

// Fill the defaults on the whole config, because ArkType infers an intersection with a piped schema as the pipe's
// output alone, which would drop `name` and `target`.
const hostConfigSchema = hostIdentitySchema
  .and(hostOptionsSchema)
  .onUndeclaredKey("reject")
  .pipe(({ name, target, sudo = false, env = {}, secretEnv = {}, path = [] }) => ({
    name,
    target,
    sudo,
    env,
    secretEnv,
    path,
  }))

export const hostDefinitionSchema = type({
  config: hostConfigSchema,
  // Type `fn` as a `HostFunction` because only "is a function" can be validated at runtime.
  fn: type("Function").as<HostFunction>(),
})

export type ValidHostDefinition = typeof hostDefinitionSchema.infer

/** A host's options once they're validated, with their defaults filled in. */
export type ValidHostOptions = Pick<ValidHostDefinition["config"], keyof HostOptions>

/**
 * Defines a host. A host script must `export default` what this function returns. `fn`'s `h.meta.sudoPassword` is a
 * `string` with `sudo: { password }`, and `undefined` when `sudo` is left off.
 */
// oxlint-disable-next-line typescript/no-generated-empty-object-type - inference falls back to it when the config sets no option, so `h.meta` sees none
export const host = <O extends HostOptions = Record<never, never>>(
  config: HostConfig<O>,
  fn: HostFunction<O>,
): HostDefinition => ({
  config,
  fn,
})
