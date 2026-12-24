import type { Result } from "ts-explicit-errors"
import { err, isErr } from "ts-explicit-errors"

import { CommandExitError } from "#core/transport/command-exit-error.ts"
import type { Shell } from "#core/transport/shell.ts"
import { quoteShellArg } from "#core/utils.ts"

export const INCORRECT_SUDO_PASSWORD_MESSAGE = "incorrect sudo password"
export const SUDO_PASSWORD_CHECK_FAILED_MESSAGE = "failed to check the sudo password"

// Record this in place of the password, so the password never reaches the record.
const RECORDED_PASSWORD = "<sudo password>"

/**
 * Returns the script that checks a password with sudo, ignoring cached credentials, with `passwordArg` as the password
 * argument. Give sudo the password on stdin with `-S`, because sudo then makes one try and stops at the end of stdin.
 * Through askpass, it makes three tries and logs three failures. Use `-p ''`, so sudo prints no prompt of its own.
 */
const buildSudoPasswordCheckScript = (passwordArg: string): string =>
  `printf '%s\\n' ${passwordArg} | sudo -k -S -p '' true`

/**
 * Checks `password` with sudo and returns whether sudo accepted it. Fails with sudo's output when sudo fails for
 * another reason, like a user who isn't in sudoers, because then the password may well be right.
 */
export const checkSudoPassword = async (shell: Shell, password: string): Promise<Result<boolean>> => {
  const passwordCheck = await shell.exec(buildSudoPasswordCheckScript(quoteShellArg(password)), {
    label: "sudo password check",
    recordedCmd: buildSudoPasswordCheckScript(RECORDED_PASSWORD),
  })
  if (isErr(passwordCheck)) {
    // Match the line sudo ends a wrong password with, like `sudo: 1 incorrect password attempt`.
    const isWrongPassword =
      passwordCheck instanceof CommandExitError && passwordCheck.output.stderr.includes("incorrect password attempt")
    return isWrongPassword ? false : err(SUDO_PASSWORD_CHECK_FAILED_MESSAGE, passwordCheck)
  }

  return true
}
