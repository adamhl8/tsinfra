import { type } from "arktype"
import type { ConditionalKeys } from "type-fest"

import type { FileComparisonValues } from "#core/session/handlers/file/comparison.ts"
import type { LinkComparisonValues } from "#core/session/handlers/link/comparison.ts"
import type { EnsureComparisonValues } from "#core/session/handlers/shared/ensure/comparison.ts"
import { keys } from "#core/utils.ts"

/** What core knows about each kind of step, by what it can do to the host, then by how it works. */
type StepGroups = Record<StepAccess, Partial<Record<StepMethod, StepCell>>>
/** What a step can do to the host: read it, or change it. */
type StepAccess = "read" | "change"
/** How a step works: it converges, or it does its work once. */
type StepMethod = "converge" | "direct"

/**
 * One cell of the step groups: the statuses its kinds can get, split by whether each is a change on the host, and its
 * kinds.
 */
interface StepCell {
  statuses: { noChange: readonly string[]; change: readonly string[] }
  kinds: Record<string, StepKindFacts>
}

/** What core knows about one kind of step. */
interface StepKindFacts {
  namedBy: StepNamedBy
}

/** What a script gives a step as its name: the command it runs, the path it manages, or a name of its own. */
export type StepNamedBy = "command" | "path" | "name"

const STEP_GROUPS = {
  read: {
    direct: {
      statuses: { noChange: ["observed"], change: [] },
      kinds: { read: { namedBy: "command" }, inspect: { namedBy: "command" } },
    },
  },
  change: {
    converge: {
      statuses: { noChange: ["unchanged", "waiting", "resume"], change: ["changed"] },
      kinds: {
        ensure: { namedBy: "name" },
        manual: { namedBy: "name" },
        file: { namedBy: "path" },
        link: { namedBy: "path" },
        dir: { namedBy: "path" },
      },
    },
    // The follow-ups, because a change step with no check has a trigger, its `after`, decide whether it acts.
    direct: {
      statuses: { noChange: ["unchanged", "resume"], change: ["ran", "ranAlways", "ranFromOpenChanges"] },
      kinds: { run: { namedBy: "name" } },
    },
  },
} as const satisfies StepGroups

const { read: readSteps, change: changeSteps } = STEP_GROUPS

// Each kind's facts, so they can be looked up by the kind.
const STEP_KIND_FACTS = { ...readSteps.direct.kinds, ...changeSteps.converge.kinds, ...changeSteps.direct.kinds }

// What a step can do to the host: read it, or change it.
const READ_STEP_KINDS = keys(readSteps.direct.kinds)
export const CHANGE_STEP_KINDS = [...keys(changeSteps.converge.kinds), ...keys(changeSteps.direct.kinds)]

const STEP_KINDS = [...READ_STEP_KINDS, ...CHANGE_STEP_KINDS]

// How a step works: it converges, or it does its work once.
export const CONVERGE_STEP_KINDS = keys(changeSteps.converge.kinds)
const DIRECT_STEP_KINDS = [...READ_STEP_KINDS, ...keys(changeSteps.direct.kinds)]

/** The steps that can change the host, whether or not they do. */
export type ChangeStepKind = (typeof CHANGE_STEP_KINDS)[number]
/** Reports whether `kind` is a step that can change the host. */
export const isChangeStepKind = (kind: StepKind): kind is ChangeStepKind =>
  CHANGE_STEP_KINDS.some((changeStepKind) => changeStepKind === kind)

/** Every kind of step. */
export type StepKind = (typeof STEP_KINDS)[number]

/** The change steps that compare the host with what they want, fix it, and compare again. */
export type ConvergeStepKind = (typeof CONVERGE_STEP_KINDS)[number]
/** The steps that do their work once, with no check before or after it. */
export type DirectStepKind = (typeof DIRECT_STEP_KINDS)[number]

/** Returns what a script gives a step of `kind` as its name. */
export const getNamedBy = (kind: StepKind): StepNamedBy => STEP_KIND_FACTS[kind].namedBy

/** The steps named by the path they manage. */
export type PathStepKind = ConditionalKeys<typeof STEP_KIND_FACTS, { namedBy: "path" }>
/** Reports whether `kind` is a step named by the path it manages. */
export const isPathStepKind = (kind: StepKind): kind is PathStepKind => getNamedBy(kind) === "path"

/** The statuses a cell's kinds can get. */
type CellStatus<Cell extends StepCell> = Cell["statuses"]["noChange" | "change"][number]

/** Each of a cell's kinds, with the statuses it can get. */
type CellKindStatuses<Cell extends StepCell> = { [K in keyof Cell["kinds"]]: CellStatus<Cell> }

type StepStatusByKind = CellKindStatuses<typeof readSteps.direct>
  & CellKindStatuses<typeof changeSteps.converge>
  & CellKindStatuses<typeof changeSteps.direct>

/** The statuses a step of kind `K` can get, from its cell of `STEP_GROUPS`. */
export type StepStatusOf<K extends StepKind> = StepStatusByKind[K]

/**
 * How a step turned out, which the session records for the output. A `changed` status means the host's state differed,
 * which is drift in `plan`. A `ran` status means a run was triggered. A `ranAlways` status means a run runs on every
 * pass, because its `after` is `"always"`, or it follows only runs that do. A `ranFromOpenChanges` status means only
 * changes still open from an earlier apply triggered a run, which is drift in `plan` too, because nothing in the pass
 * explains it. A `resume` status means a change step was in sync, but its change is still open from an earlier apply. A
 * `waiting` status means a step it needs would change, so `plan` skipped reading the host's state. An `observed` status
 * is a read or an inspect, which only looks.
 */
export type StepStatus = ConvergeStepStatus | DirectStepStatus
/** The statuses of a converge step. */
export type ConvergeStepStatus = CellStatus<typeof changeSteps.converge>
/** The statuses of a direct step. */
export type DirectStepStatus = CellStatus<typeof readSteps.direct> | CellStatus<typeof changeSteps.direct>

// Each cell's `change` statuses, joined.
export const CHANGE_STATUSES = [
  ...readSteps.direct.statuses.change,
  ...changeSteps.converge.statuses.change,
  ...changeSteps.direct.statuses.change,
]
/** The statuses that are a change on the host. */
export type ChangeStatus = (typeof CHANGE_STATUSES)[number]

// Every change but `ranAlways`, because apply makes that one on every pass.
export const DRIFT_STATUSES = CHANGE_STATUSES.filter((status): status is DriftStatus => status !== "ranAlways")
/** The changes that are drift, which make `plan` exit 2. */
export type DriftStatus = Exclude<ChangeStatus, "ranAlways">

// Refuse an empty name, path, or command.
// An empty command is a `sh` syntax error, and an empty name leaves a blank in the output.
export const nonEmptyStringSchema = type("string > 0")

/** What a step's handler gives: the status to record, and the value to give the script. */
export interface HandlerReturn<K extends StepKind, T> {
  status: StepStatusOf<K>
  value: T
}

/** How the host's state compared with what a step wants. */
export type ComparisonValues = EnsureComparisonValues | FileComparisonValues | LinkComparisonValues
