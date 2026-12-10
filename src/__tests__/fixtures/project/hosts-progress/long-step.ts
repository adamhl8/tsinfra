import { host } from "tsinfra"

// Give the read a long, multi-line command, so the progress line has to cut it to one line that fits.
export default host({ name: "long-step", target: "@local" }, async (h) => {
  await h.read(`true # ${"x".repeat(100)}\ntrue`)
})
