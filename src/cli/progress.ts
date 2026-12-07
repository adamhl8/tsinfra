import process from "node:process"
import readline from "node:readline"

import { sliceAnsi } from "bun"

import type { HostRecord } from "#core/recorder/records/host.ts"
import type { StepRecord } from "#core/recorder/records/step.ts"
import type { Mode } from "#mode.ts"
import { renderStepKindAndName } from "#report.ts"
import { styleMuted, styleValue } from "#styles.ts"
import { countOf } from "#utils.ts"

const MODE_VERBS: Record<Mode, string> = { plan: "Planning", apply: "Applying" }
const PROGRESS_POLL_MS = 100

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

/** The progress line on stderr, which shows what tsinfra is doing until each host's block prints. */
export interface ProgressDisplay {
  /** Shows that `hostCount` hosts are being prepared. */
  showPreparing: (hostCount: number) => void
  /** Shows the host whose record is `hostRecord`, and redraws the line each time a new step starts. */
  showHost: (hostRecord: HostRecord) => void
  /** Stops showing anything, and erases the line. */
  clear: () => void
  /** Erases the line, and draws nothing until `resume`. */
  pause: () => void
  /** Draws the line again after `pause`, with whatever it would show now. */
  resume: () => void
}

/** Creates the progress display, which shows nothing when stderr isn't a terminal. */
export const createProgressDisplay = (mode: Mode): ProgressDisplay => {
  let shownProgress: string | undefined
  let stopPoll: (() => void) | undefined
  let isPaused = false

  // Keep `shownProgress` while paused, so `resume` draws what the line would show now.
  const showProgress = (progress: string) => {
    const isDrawn = shownProgress !== undefined && !isPaused
    shownProgress = progress
    if (isPaused) return
    if (isDrawn) eraseProgress()
    printProgress(progress)
  }

  const stopPolling = () => {
    stopPoll?.()
    stopPoll = undefined
  }

  const showHost = (hostRecord: HostRecord) => {
    stopPolling()
    let shownStep: StepRecord | undefined
    showProgress(formatHostProgress(hostRecord.name, mode, shownStep))
    if (!process.stderr.isTTY) return

    // Read the running step on a timer, because the session pushes each step's record onto `hostRecord` when it starts.
    // Keep the last step shown between steps, so the line doesn't flicker back to the host alone.
    const poll = setInterval(() => {
      const { runningStep } = hostRecord
      if (!runningStep || runningStep === shownStep) return
      shownStep = runningStep
      showProgress(formatHostProgress(hostRecord.name, mode, shownStep))
    }, PROGRESS_POLL_MS)
    stopPoll = () => {
      clearInterval(poll)
    }
  }

  return {
    showPreparing: (hostCount) => {
      stopPolling()
      showProgress(formatPreparingProgress(hostCount))
    },
    showHost,
    clear: () => {
      stopPolling()
      shownProgress = undefined
      if (!isPaused) eraseProgress()
    },
    pause: () => {
      if (isPaused) return
      isPaused = true
      if (shownProgress !== undefined) eraseProgress()
    },
    resume: () => {
      if (!isPaused) return
      isPaused = false
      if (shownProgress !== undefined) printProgress(shownProgress)
    },
  }
}
