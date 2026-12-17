// The address Debian and Ubuntu give the host's own name in `/etc/hosts`.
const OWN_NAME_ADDRESS = "127.0.1.1"

const WHITESPACE = /\s+/v

/** Returns `etcHosts` with `name` on its line for 127.0.1.1, or on a new line at the end when it has none. */
export const toEtcHosts = (etcHosts: string, name: string) => {
  const ownNameLine = `${OWN_NAME_ADDRESS}\t${name}`
  const trimmedEtcHosts = etcHosts.trimEnd()
  const lines = trimmedEtcHosts === "" ? [] : trimmedEtcHosts.split("\n")
  const isOwnNameLine = (line: string) => line.trim().split(WHITESPACE)[0] === OWN_NAME_ADDRESS
  const newLines = lines.some(isOwnNameLine)
    ? lines.map((line) => (isOwnNameLine(line) ? ownNameLine : line))
    : [...lines, ownNameLine]
  return `${newLines.join("\n")}\n`
}
