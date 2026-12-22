import { type } from "arktype"

import type { Content } from "#core/shared/content.ts"
import { CONTENT_DESCRIPTION, contentSchema } from "#core/shared/content.ts"

/** The options that go with a tool's command, apart from its environment, which its shell sets. */
export interface ToolCommandOptions {
  /** Sends this to the command's stdin: a string, bytes, or a `Blob` like `bun.file(...)`, up to 10 MB. */
  input?: Content
  /** Masks the command's output like a secret, here and in every later command on the host. */
  maskOutput?: boolean
}

// Check `input` in a narrow, because ArkType's summary for `contentSchema` names different types depending on the value.
const inputSchema = type("unknown")
  .narrow((value, ctx) => contentSchema.allows(value) || ctx.reject({ expected: CONTENT_DESCRIPTION }))
  .as<Content>()

export const toolCommandOptionsSchema = type
  .declare<ToolCommandOptions>()
  .type({ "input?": inputSchema, "maskOutput?": "boolean" })

/**
 * The options that go with a tool's command after validation, with their defaults set. `input` has no default, so it
 * can be unset.
 */
export interface ValidToolCommandOptions {
  input: Content | undefined
  maskOutput: boolean
}
