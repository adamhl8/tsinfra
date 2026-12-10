import process from "node:process"
import readline from "node:readline"

import { sliceAnsi } from "bun"

import type { StepRecord } from "#core/recorder/records/step.ts"
import type { Mode } from "#mode.ts"
import { renderStepKindAndName } from "#report.ts"
import { styleMuted, styleValue } from "#styles.ts"
import { countOf } from "#utils.ts"

const MODE_VERBS: Record<Mode, string> = { plan: "Planning", apply: "Applying" }

/** Formats the progress line shown while every host is prepared. */
const formatPreparingProgress = (hostCount: number): string =>
  styleMuted(`Preparing ${countOf(hostCount, "host", "hosts")}...`)

/**
 * Formats the progress line shown while the host `name` runs, with its name in the value color like the sudo prompt.
 * Adds the running step's kind and name the way the report shows them, with only the name's first line.
 */
const formatHostProgress = (name: string, mode: Mode, runningStep: StepRecord | undefined): string => {
  const hostProgress = `${styleMuted(`${MODE_VERBS[mode]} host '`)}${styleValue(name)}${styleMuted("'")}`
  if (!runningStep) return `${hostProgress}${styleMuted("...")}`

  const stepProgress = renderStepKindAndName(runningStep)
  return `${hostProgress} ${styleMuted("·")} ${stepProgress}${styleMuted("...")}`
}

/**
 * Prints `progress` on stderr with no newline, so `eraseProgress` can erase it. Prints nothing when stderr isn't a
 * terminal, so a log or a pipe gets only the report.
 */
const printProgress = (progress: string) => {
  if (!process.stderr.isTTY) return
  // Cut the line one column short of the terminal's width, because a line that wraps leaves rows `eraseProgress` can't
  // reach.
  const { columns } = process.stderr
  process.stderr.write(sliceAnsi(progress, 0, columns - 1, "…"))
}

/** Erases the progress line, so what prints next starts at the beginning of an empty line. */
const eraseProgress = () => {
  if (!process.stderr.isTTY) return
  readline.clearLine(process.stderr, 0)
  readline.cursorTo(process.stderr, 0)
}

/** Ends the progress line, so it stays on screen and what prints next starts below it. */
const keepProgress = () => {
  if (!process.stderr.isTTY) return
  process.stderr.write("\n")
}

/** The progress line on stderr, which shows what tsinfra is doing until each host's block prints. */
export interface ProgressDisplay {
  /** Shows that `hostCount` hosts are being prepared. */
  showPreparing: (hostCount: number) => void
  /** Shows that the host `name` runs. */
  showHost: (name: string) => void
  /** Shows the step whose record is `stepRecord` beside the host, until the next step starts. */
  showStep: (stepRecord: StepRecord) => void
  /** Stops showing anything, and erases the line. */
  clear: () => void
  /** Keeps the line on screen, with the running step, and draws nothing until `resume`. */
  pause: () => void
  /** Draws a new line below what printed after `pause`, with whatever it would show now. */
  resume: () => void
}

/** Creates the progress display, which shows nothing when stderr isn't a terminal. */
export const createProgressDisplay = (mode: Mode): ProgressDisplay => {
  let shownProgress: string | undefined
  let shownHostName: string | undefined
  let isPaused = false

  // Keep `shownProgress` while paused, so `resume` draws what the line would show now.
  const showProgress = (progress: string) => {
    const isDrawn = shownProgress !== undefined && !isPaused
    shownProgress = progress
    if (isPaused) return
    if (isDrawn) eraseProgress()
    printProgress(progress)
  }

  return {
    showPreparing: (hostCount) => {
      shownHostName = undefined
      showProgress(formatPreparingProgress(hostCount))
    },
    showHost: (name) => {
      shownHostName = name
      showProgress(formatHostProgress(shownHostName, mode, undefined))
    },
    showStep: (stepRecord) => {
      // Show a step only beside its host, because a step runs only in a host's session.
      if (shownHostName === undefined) return
      showProgress(formatHostProgress(shownHostName, mode, stepRecord))
    },
    clear: () => {
      shownHostName = undefined
      shownProgress = undefined
      if (!isPaused) eraseProgress()
    },
    pause: () => {
      if (isPaused) return
      isPaused = true
      // Keep the line above what prints while paused, like a prompt, so it says which host and step that's for.
      if (shownProgress !== undefined) keepProgress()
    },
    resume: () => {
      if (!isPaused) return
      isPaused = false
      if (shownProgress !== undefined) printProgress(shownProgress)
    },
  }
}
