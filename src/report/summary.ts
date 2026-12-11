import { entries, sumBy } from "remeda"

import { CHANGE_STATUSES, DRIFT_STATUSES } from "#core/session/step.ts"
import type { Mode } from "#mode.ts"
import { planReminderElement } from "#report/format/elements/asides.ts"
import { promptCountsElement, statusTextElement, warningCountElement } from "#report/format/elements/summary.ts"
import { COLUMN_GAP } from "#report/format/layout.ts"
import { PROMPT_WORDS } from "#report/format/prompt.ts"
import type { Detail, EntryStatus, HostBlock, StatusLineEntry, StepLog } from "#report/host-block.ts"
import { flattenStepEntries } from "#report/host-block.ts"
import { getMaxWidth, padToWidth } from "#report/utils.ts"
import { countOf } from "#utils.ts"

const PLAN_REMINDER = "Steps after a change were checked without that change, so apply may differ."

/** Returns the block's status line entries, in order, without the host logs between them. */
const getStatusLineEntries = (hostBlock: HostBlock): StatusLineEntry[] =>
  hostBlock.entries.filter((hostBlockEntry) => hostBlockEntry.kind !== "hostLog")

/** Reports whether `status` is one of `statuses`. */
const isOneOf = (status: EntryStatus, statuses: readonly EntryStatus[]): boolean => statuses.includes(status)

/** Reports whether any status line entry in the block has one of `statuses`. */
const hasStatus = (hostBlock: HostBlock, statuses: readonly EntryStatus[]): boolean =>
  getStatusLineEntries(hostBlock).some(({ status }) => isOneOf(status, statuses))

/** Reports whether the host failed, which the block shows as a `failed` entry. */
export const hasFailed = (hostBlock: HostBlock): boolean => hasStatus(hostBlock, ["failed"])

/**
 * Reports whether a step found the host different from the script, which is drift, and makes `plan` exit 2. A follow-up
 * that only an open change triggered counts too, because nothing else in the pass explains it, and `apply` would run
 * it.
 */
export const hasDrift = (hostBlock: HostBlock): boolean => hasStatus(hostBlock, DRIFT_STATUSES)

/** Returns the step logs a shown detail holds: the rows under the step, or the ones among its commands. */
const getStepLogs = (detail: Detail): StepLog[] => {
  if (detail.kind === "stepLogs") return detail.stepLogs
  if (detail.kind !== "stepEntries") return []

  return flattenStepEntries(detail.stepEntries).filter((entry) => entry.kind === "stepLog")
}

/**
 * Returns how many distinct `warn` step logs a step's shown details hold, so one it logged before and after the fix
 * counts once, wherever it shows.
 */
const countWarnStepLogs = (statusLineEntry: StatusLineEntry): number => {
  const stepLogs = statusLineEntry.details.flatMap((detail) => getStepLogs(detail))
  const warningTexts = stepLogs.flatMap(({ logKind, text }) => (logKind === "warn" ? [text] : []))
  return new Set(warningTexts).size
}

/**
 * Returns how many warnings the block shows: the host's own, each status line's, a step's logs included, and each host
 * log's.
 */
const countWarnings = (hostBlock: HostBlock): number => {
  const warnHostLogs = hostBlock.entries.filter(
    (hostBlockEntry) => hostBlockEntry.kind === "hostLog" && hostBlockEntry.logKind === "warn",
  )
  const statusLineEntries = getStatusLineEntries(hostBlock)
  const stepWarningDetails = statusLineEntries.flatMap(({ details }) =>
    details.filter(({ kind }) => kind === "stepWarning"),
  )
  const warnStepLogCount = sumBy(statusLineEntries, countWarnStepLogs)
  return hostBlock.warnings.length + warnHostLogs.length + stepWarningDetails.length + warnStepLogCount
}

/**
 * Formats how many prompts the status lines show, by when each reaches the person, like `(1 will prompt, 1 may
 * prompt)`. Returns undefined when none do.
 */
const formatPromptCounts = (statusLineEntries: StatusLineEntry[]): string | undefined => {
  const promptWhens = statusLineEntries.flatMap(({ details }) =>
    details.flatMap((detail) => (detail.kind === "prompt" ? [detail.when] : [])),
  )
  const promptCounts = entries(PROMPT_WORDS).flatMap(([when, word]) => {
    const count = promptWhens.filter((promptWhen) => promptWhen === when).length
    return count > 0 ? [`${count} ${word}`] : []
  })
  return promptCounts.length === 0 ? undefined : promptCountsElement(`(${promptCounts.join(", ")})`)
}

const formatHostStatus = (hostBlock: HostBlock): string => {
  if (hasFailed(hostBlock)) return statusTextElement("failed", "failed")

  const statusLineEntries = getStatusLineEntries(hostBlock)
  // Count triggered runs too, so the count matches the `~` and `>` lines in the block.
  const changeCount = statusLineEntries.filter(({ status }) => isOneOf(status, CHANGE_STATUSES)).length
  const waitingCount = statusLineEntries.filter(({ status }) => status === "waiting").length
  // Count warnings too, the host's, a step's, and a log's, so one isn't lost when the blocks have scrolled away.
  const warningCount = countWarnings(hostBlock)
  // Say how many of the changes prompt, so one that needs a person isn't lost when the blocks have scrolled away.
  const promptCounts = formatPromptCounts(statusLineEntries)

  // Leave the comma between the counts unstyled.
  const counts: string[] = []
  const changeCountText = statusTextElement("changed", countOf(changeCount, "change", "changes"))
  if (changeCount > 0) counts.push(promptCounts === undefined ? changeCountText : `${changeCountText} ${promptCounts}`)
  if (waitingCount > 0) counts.push(statusTextElement("waiting", `${waitingCount} waiting`))
  if (counts.length === 0) counts.push(statusTextElement("unchanged", "unchanged"))
  if (warningCount > 0) counts.push(warningCountElement(countOf(warningCount, "warning", "warnings")))
  return counts.join(", ")
}

/**
 * Renders one line per host from its block from `toShownHostBlock`, with the plan reminder first when anything would
 * change. Each count is of what the block shows, so it matches the lines above it.
 */
export const renderSummary = (hostBlocks: HostBlock[], mode: Mode): string => {
  const nameWidth = getMaxWidth(hostBlocks.map(({ name }) => name))
  const hostLines = hostBlocks.map(
    (hostBlock) => `${padToWidth(hostBlock.name, nameWidth)}${COLUMN_GAP}${formatHostStatus(hostBlock)}`,
  )

  // Check the shown blocks for drift, because a step with drift shows at every level.
  const hasAnyDrift = mode === "plan" && hostBlocks.some((hostBlock) => hasDrift(hostBlock))
  return [...(hasAnyDrift ? [planReminderElement(PLAN_REMINDER), ""] : []), ...hostLines].join("\n")
}
