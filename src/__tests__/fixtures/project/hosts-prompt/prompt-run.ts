import { host } from "tsinfra"

// Fail after the run, so the saved state keeps its open changes for the test to read.
export default host({ name: "prompt-run", target: "@local" }, async (h) => {
  const marker = await h.ensure("Make marker", {
    want: true,
    check: 'test -f "$MARKER_FILE"',
    fix: 'touch "$MARKER_FILE"',
  })
  await h.run("Log out", { after: [marker], prompt: "Log out and back in." })
  await h.run("Fail", { after: "always", command: "exit 1" })
})
