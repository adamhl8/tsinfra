import process from "node:process"

import { findCause, isErr, messageChain } from "ts-explicit-errors"

import { prepareBaseTransport } from "#core/hosts/prepare/host-details.ts"
import { closeConnections, getLocalTransport } from "#core/transport.ts"
import { CommandExitError } from "#core/transport/command-exit-error.ts"
import { createShell } from "#core/transport/shell.ts"

/** Returns an error's message chain, with the label and the stderr of the command that failed. */
const toPlainError = (error: Error) => {
  const exitError = findCause(error, CommandExitError)
  return { message: messageChain(error), label: exitError?.label, stderr: exitError?.output.stderr }
}

// Run one command on the target, close its connection, and print the output or the error.
// Name the target twice, so the close shows it runs once per target.
const [target = "", cmd = ""] = process.argv.slice(2)

const transport = await prepareBaseTransport(createShell(getLocalTransport()), target)
const output = isErr(transport) ? transport : await transport(cmd)
await closeConnections([target, target])

console.log(JSON.stringify(isErr(output) ? toPlainError(output) : output))
