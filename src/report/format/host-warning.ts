import type { NamedFact } from "#core/hosts/prepare/host-details/facts.ts"
import packageJson from "#package.json" with { type: "json" }
import { reportRequestElement, warningLabelElement } from "#report/format/elements/asides.ts"
import { warningValueElement } from "#report/format/elements/values.ts"
import type { HostWarning } from "#report/host-block.ts"

/** A host warning's line, and the request under it to report the value tsinfra has no name for. */
export interface FormattedHostWarning {
  line: string
  reportRequest: string
}

// Point each fact's words at the value it's about, which follows them.
const UNKNOWN_FACT_WORDS: Record<NamedFact, string> = {
  platform: "unknown platform ->",
  arch: "unknown CPU architecture ->",
}

// Keep the request with the warning's words, not as a hint, because it's tsinfra's own request, the same for every value.
const UNKNOWN_FACT_REPORT_REQUEST = `please report it at ${packageJson.bugs.url}, so tsinfra can name it`

/**
 * Formats a warning about the whole host, like `warning: unknown platform -> freebsd (h.facts.platform)`, with the
 * value after its words and where the script reads it after that, and the request to report the value under it.
 */
export const formatHostWarning = (hostWarning: HostWarning): FormattedHostWarning => {
  const { fact, value } = hostWarning
  const label = warningLabelElement("warning")
  const valueText = warningValueElement(value)
  const line = `${label} ${UNKNOWN_FACT_WORDS[fact]} ${valueText} (h.facts.${fact})`
  const reportRequest = reportRequestElement(UNKNOWN_FACT_REPORT_REQUEST)
  return { line, reportRequest }
}
