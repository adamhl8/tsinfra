import process from "node:process"
import type { Key } from "node:readline"
import readline from "node:readline"

/** What a person answered a prompt with: Enter, or Ctrl-D to skip the host. */
type KeyAnswer = "enter" | "skip"

/** Reads a prompt's keys from the terminal, without echoing them, until it's closed. */
interface KeyReader {
  /** Resolves at the next Enter, or at Ctrl-D, at once when Ctrl-D was already pressed. */
  nextKey: () => Promise<KeyAnswer>
  /** Returns whether Ctrl-D was pressed since the reader opened. */
  isSkipped: () => boolean
  /** Stops reading, and leaves stdin as it was found. */
  close: () => void
}

/**
 * Opens a reader for the keys of a prompt that waits on Enter. Ctrl-C ends the run at once. Between calls of `nextKey`,
 * like during a check, an Enter is dropped, so it never queues another check. A Ctrl-D is kept, so it always wins.
 */
export const openKeyReader = (): KeyReader => {
  const { stdin } = process
  let isSkipped = false
  let pendingKey: PromiseWithResolvers<KeyAnswer> | undefined

  const answer = (keyAnswer: KeyAnswer) => {
    pendingKey?.resolve(keyAnswer)
    pendingKey = undefined
  }

  // Match Enter by both of its names, because a terminal sends `\r` and a pipe sends `\n`.
  const onKeypress = (_char: string | undefined, key: Key | undefined) => {
    if (key?.ctrl === true && key.name === "c") {
      // Raise `SIGINT` again, because raw mode takes Ctrl-C as a key, and the run should end as usual.
      // Turn raw mode off first, so the terminal is as it was when the run ends.
      stdin.setRawMode(false)
      process.kill(process.pid, "SIGINT")
    } else if (key?.ctrl === true && key.name === "d") {
      isSkipped = true
      answer("skip")
    } else if (key?.name === "return" || key?.name === "enter") answer("enter")
  }

  const close = () => {
    stdin.off("keypress", onKeypress)
    stdin.setRawMode(false)
    stdin.pause()
  }

  readline.emitKeypressEvents(stdin)
  stdin.setRawMode(true)
  stdin.on("keypress", onKeypress)
  stdin.resume()

  return {
    nextKey: async () => {
      if (isSkipped) return "skip"
      pendingKey ??= Promise.withResolvers<KeyAnswer>()
      return pendingKey.promise
    },
    isSkipped: () => isSkipped,
    close,
  }
}
