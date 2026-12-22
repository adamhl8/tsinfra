import { type } from "arktype"
import { intersection } from "remeda"

import { absolutePathSchema, noParentSegmentSchema } from "#core/shared/host-path.ts"
import { quoteNames } from "#utils.ts"

/** What a host, a step, or a tool call sets in the environment of its commands. */
export interface EnvOptions {
  /**
   * Variables exported to the commands. A host's reach every step's commands. A step's reach every command it runs,
   * including its functions' tool calls. A tool call's reach its one command. When more than one sets a name, the tool
   * call's value wins, then the step's, then the host's.
   */
  env?: Record<string, string>
  /**
   * Variables like `env`, whose values show as `[MASKED]` wherever they'd show. A host's are masked from the start, and
   * a step's or a tool call's from that step or call on.
   */
  secretEnv?: Record<string, string>
  /**
   * Directories that go in front of `PATH`, in this order, for the same commands as `env`. A tool call's go first, then
   * its step's, then the host's. Each is absolute, or starts with `~/` for the SSH user's home, and it doesn't have to
   * exist yet.
   */
  path?: string[]
}

// Require a valid variable name, because an invalid one turns its line of the prelude into a different command.
const VAR_NAME_PATTERN = /^[A-Z_a-z]\w*$/v

// Check the names in a narrow, because ArkType's own message for a key that fails a pattern is "must be removed".
const envVariablesSchema = type("Record<string, string>").narrow((variables, ctx) => {
  const invalidNames = Object.keys(variables).filter((name) => !VAR_NAME_PATTERN.test(name))
  return (
    invalidNames.length === 0
    || ctx.reject({
      expected: "valid variable names, of letters, digits, and underscores, not starting with a digit",
      actual: quoteNames(invalidNames),
    })
  )
})

// Refuse a `:`, because `PATH` splits on it.
const pathEntrySchema = absolutePathSchema
  .and(noParentSegmentSchema)
  .narrow((entry, ctx) => !entry.includes(":") || ctx.mustBe("a path without a ':'"))

// Refuse a name in both, because only one value can reach the command.
export const envOptionsSchema = type
  .declare<EnvOptions>()
  .type({ "env?": envVariablesSchema, "secretEnv?": envVariablesSchema, "path?": pathEntrySchema.array() })
  .narrow(({ env = {}, secretEnv = {} }, ctx) => {
    const sharedNames = intersection(Object.keys(env), Object.keys(secretEnv))
    return (
      sharedNames.length === 0
      || ctx.reject({ expected: "names in only one of env and secretEnv", actual: quoteNames(sharedNames) })
    )
  })
