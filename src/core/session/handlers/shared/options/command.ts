import { type } from "arktype"

import type { Content } from "#core/shared/content.ts"
import { CONTENT_DESCRIPTION, contentSchema } from "#core/shared/content.ts"

/** The `sudo` option, which `callStep` handles itself, before a step's handler runs. */
export interface SudoOptions {
  /** Runs the step's commands as root, in `plan` as well as `apply`. */
  sudo?: boolean
}

export const sudoOptionsSchema = type.declare<SudoOptions>().type({ "sudo?": "boolean" })

/** The `input` option, for a command that reads data on its stdin. */
export interface InputOptions {
  /** Sends this to the command's stdin: a string, bytes, or a `Blob` like `bun.file(...)`, up to 10 MB. */
  input?: Content
}

// Check `input` in a narrow, because ArkType's summary for `contentSchema` names different types depending on the value.
const inputSchema = type("unknown")
  .narrow((value, ctx) => contentSchema.allows(value) || ctx.reject({ expected: CONTENT_DESCRIPTION }))
  .as<Content>()

export const inputOptionsSchema = type.declare<InputOptions>().type({ "input?": inputSchema })

/** The `maskOutput` option, for a command whose output is a secret. */
export interface MaskOptions {
  /** Masks the command's output like a secret, here and in every later command on the host. */
  maskOutput?: boolean
}

export const maskOptionsSchema = type.declare<MaskOptions>().type({ "maskOutput?": "boolean" })
