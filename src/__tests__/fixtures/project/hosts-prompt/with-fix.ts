import { host } from "tsinfra"

// Count the check's calls in `$COUNT_FILE`, and match from call `$MATCH_ON` on, as if the fix or a person did the work.
const COUNTING_CHECK =
  'n=$(($(cat "$COUNT_FILE" 2>/dev/null || echo 0) + 1)); echo "$n" > "$COUNT_FILE"; [ "$n" -ge "$MATCH_ON" ]'

export default host({ name: "with-fix", target: "@local" }, async (h) => {
  await h.manual("Set handlers", {
    want: true,
    check: COUNTING_CHECK,
    fix: "true",
    prompt: "Approve the prompts macOS shows.",
  })
})
