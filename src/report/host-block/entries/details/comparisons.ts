import type { FileComparisonValues } from "#core/session/handlers/file/comparison.ts"
import type { ComparisonValues, StepKind } from "#core/session/step.ts"
import type { Detail } from "#report/host-block.ts"
import type { Verbosity } from "#report/verbosity.ts"

// Every kind but an exit code and a boolean says what the host has.
const IS_YES_OR_NO: Record<ComparisonValues["kind"], boolean> = {
  exit: true,
  boolean: true,
  string: false,
  list: false,
  set: false,
  record: false,
  file: false,
  link: false,
}

/** Checks whether `values` only say yes or no, like an exit code, and not what the host has. */
export const isYesOrNo = (values: ComparisonValues): boolean => IS_YES_OR_NO[values.kind]

/** Returns how a file differs: a diff when its content is text, then its comparison values. */
const toFileComparisonDetails = (values: FileComparisonValues, from: Verbosity): Detail[] => {
  const { content } = values
  const diffDetails: Detail[] =
    content.kind === "text" ? [{ kind: "diff", got: content.got, want: content.want, from }] : []
  return [...diffDetails, { kind: "fileComparisonValues", values, from }]
}

/**
 * Returns how a value differs, for a step that changes it or a step that failed to. It takes the level its caller
 * decides, because the same values show from 0 on a change and from 1 before a failed fix. Takes the step's kind,
 * because a `dir` step records a record `want`'s values, but shows its mode like a file's.
 */
export const toComparisonValuesDetails = (values: ComparisonValues, stepKind: StepKind, from: Verbosity): Detail[] => {
  if (values.kind === "file") return toFileComparisonDetails(values, from)
  if (values.kind === "link") return [{ kind: "linkComparisonValues", values, from }]
  if (values.kind === "record" && stepKind === "dir") return [{ kind: "dirComparisonValues", values, from }]
  return [{ kind: "ensureComparisonValues", values, from }]
}
