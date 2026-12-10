import { once } from "node:events"
import process from "node:process"

import { openKeyReader } from "#core/terminal/read-keys.ts"

const PROMPT = "press: "
const { stdin, stderr } = process

const reader = openKeyReader()
stderr.write(PROMPT)

// Wait for the first key, then prompt again, so the first key comes in while no `nextKey` waits.
if (process.argv[2] === "before-next-key") {
  await once(stdin, "keypress")
  stderr.write(PROMPT)
}

const key = await reader.nextKey()
reader.close()

// Print what came back, and whether stdin was left as it was found.
console.log(
  JSON.stringify({
    key,
    isSkipped: reader.isSkipped(),
    isRaw: stdin.isRaw,
    keypressListeners: stdin.listenerCount("keypress"),
  }),
)
