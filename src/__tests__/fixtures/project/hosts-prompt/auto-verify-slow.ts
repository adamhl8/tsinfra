import { host } from "tsinfra"

// Count the check's calls in `$COUNT_FILE`, and match from call `$MATCH_ON` on, as if a person did the work by then.
const COUNTING_CHECK =
  'n=$(($(cat "$COUNT_FILE" 2>/dev/null || echo 0) + 1)); echo "$n" > "$COUNT_FILE"; [ "$n" -ge "$MATCH_ON" ]'

// Check only once a minute, longer than a test waits, so only Enter can run the check in time.
export default host({ name: "auto-verify-slow", target: "@local" }, async (h) => {
  await h.manual("Grant access", {
    want: true,
    check: COUNTING_CHECK,
    prompt: "Turn on Full Disk Access.",
    autoVerify: { interval: 60_000 },
  })
})
