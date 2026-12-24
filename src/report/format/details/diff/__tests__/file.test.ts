import { describe, expect, it } from "bun:test"

import { formatFileDiff } from "#report/format/details/diff/file.ts"
import { toDetailLimits } from "#report/format/details/shared/limits.ts"

const numberedLines = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}${index}`).join("\n")

describe("formatFileDiff", () => {
  it.each([0, 1] as const)("should show a note, not a diff, when the diff takes too long at level %d", (verbosity) => {
    expect(
      formatFileDiff(numberedLines("a", 20_000), numberedLines("b", 20_000), toDetailLimits(verbosity)),
    ).toStrictEqual(["diff took too long to compute, run with -vv to see it"])
  })

  it("should hide a diff longer than 10 lines, and say how long it is", () => {
    expect(formatFileDiff(numberedLines("a", 6), numberedLines("b", 5), toDetailLimits(0))).toStrictEqual([
      "long diff (11 lines), run with --verbose to see it",
    ])
  })

  it("should show a diff of exactly 10 lines, not counting the rules around it", () => {
    expect(formatFileDiff(numberedLines("a", 5), numberedLines("b", 5), toDetailLimits(0))).toHaveLength(12)
  })

  it("should show a long diff in full from level 1, framed by a rule above and below", () => {
    const diffLines = formatFileDiff(numberedLines("a", 10), numberedLines("b", 10), toDetailLimits(1))
    const rule = "─".repeat(6)

    expect(diffLines).toHaveLength(22)
    expect([diffLines[0], diffLines.slice(10, 12), diffLines.at(-1)]).toStrictEqual([rule, ["   -a9", " 1 +b0"], rule])
  })
})
