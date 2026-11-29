import { describe, expect, it } from "bun:test"

import {
  changeOnce,
  createBrokenLink,
  failRead,
  planBlock,
  resumeAfterFailedApply,
  runNamedHost,
  runOnce,
} from "#__tests__/host-runs.ts"
import { getExitCode } from "#cli/exit-code.ts"
import { renderHostBlock } from "#report.ts"
import { toShownHostBlock } from "#report/filter.ts"
import { toHostBlock } from "#report/host-block.ts"
import { renderSummary } from "#report/summary.ts"

// Match a status line for a change or a triggered run, like `  ~ change: (ensure) Pending`.
const CHANGE_STATUS_LINE = /^ {2}[>~] /mv

describe("getExitCode", () => {
  it("should be 0 from plan when the only change is a run", async () => {
    expect(getExitCode([await planBlock(runOnce)], "plan")).toBe(0)
  })

  it("should be 2 from plan when a host has drift", async () => {
    expect(getExitCode([await planBlock(changeOnce)], "plan")).toBe(2)
  })

  it("should be 2 from plan when only an open change triggered a run", async () => {
    const hostBlock = toHostBlock(await resumeAfterFailedApply("plan"), "plan")

    expect(getExitCode([hostBlock], "plan")).toBe(2)
  })

  it("should be 0 from apply when a host has drift", async () => {
    expect(getExitCode([await planBlock(changeOnce)], "apply")).toBe(0)
  })

  it("should be 0 from plan when the only finding is a warning", async () => {
    const { linkPath, target } = await createBrokenLink()
    const hostBlock = await planBlock(async (h) => {
      await h.link(linkPath, target)
    })

    expect(getExitCode([hostBlock], "plan")).toBe(0)
  })

  it("should be 1 when a host fails, even with drift on another", async () => {
    const hostBlocks = [await planBlock(changeOnce, "a"), await planBlock(failRead, "b")]

    expect(getExitCode(hostBlocks, "plan")).toBe(1)
  })

  // Cover each status `hasDrift` counts, so a drift entry can't be hidden at the default level.
  it.each([
    { description: "a step that would change", runHostRecord: async () => runNamedHost("a", changeOnce, "plan") },
    { description: "a run only an open change triggered", runHostRecord: async () => resumeAfterFailedApply("plan") },
  ])("should show a line and the reminder when plan exits 2 for $description", async ({ runHostRecord }) => {
    const hostBlock = toHostBlock(await runHostRecord(), "plan")
    const shownHostBlock = toShownHostBlock(hostBlock, 0)

    expect(getExitCode([hostBlock], "plan")).toBe(2)
    expect(renderHostBlock(shownHostBlock, { verbosity: 0 })).toMatch(CHANGE_STATUS_LINE)
    expect(renderSummary([shownHostBlock], "plan")).toStartWith(
      "Steps after a change were checked without that change, so apply may differ.",
    )
  })
})
