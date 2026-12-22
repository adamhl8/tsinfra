import type { Type } from "arktype"
import type { Result } from "ts-explicit-errors"
import { isErr } from "ts-explicit-errors"

import { createStepNameClaims } from "#core/session/call-step/step-names.ts"
import type { CliContext, HandlerContext, HostContext, HostSetup } from "#core/session/context.ts"
import type { HandlerOptions, StepShellOptions } from "#core/session/handlers/shared/options/step.ts"
import { splitStepOptions } from "#core/session/handlers/shared/options/step.ts"
import { validateInput } from "#core/session/handlers/shared/validate-input.ts"
import type { ChangeTools, Exec, GetToolShell, Inspect, ReadTools } from "#core/session/handlers/tools.ts"
import { execCommand, inspectCommand } from "#core/session/handlers/tools.ts"
import type { CallOrFail, ScriptBoundary } from "#core/session/script-boundary.ts"
import type { HandlerReturn, StepKind } from "#core/session/step.ts"
import { getNamedBy, nonEmptyStringSchema } from "#core/session/step.ts"

/** One call of a step's method on `h`: what the script gave it, and the schema its options have to match. */
interface StepCall<K extends StepKind, S extends StepOptionsSchema> {
  name: unknown
  kind: K
  options: unknown
  optionsSchema: S
}

/** The schema of every option a step takes. It leaves the shell options' defaults unset, for `splitStepOptions` to set. */
type StepOptionsSchema = Type & { infer: StepShellOptions }

/** Returns the tools a step's functions are given, running each call's command on its own shell from `getToolShell`. */
const createTools = (callOrFail: CallOrFail, getToolShell: GetToolShell) => {
  const readTool: Exec = async (cmd, options) =>
    callOrFail(async () => execCommand({ toolName: "read", getToolShell }, cmd, options))
  const inspectTool: Inspect = async (cmd, options) =>
    callOrFail(async () => inspectCommand({ toolName: "inspect", getToolShell }, cmd, options))
  const execTool: Exec = async (cmd, options) =>
    callOrFail(async () => execCommand({ toolName: "exec", getToolShell }, cmd, options))
  const readTools: ReadTools = { read: readTool, inspect: inspectTool }
  const changeTools: ChangeTools = { exec: execTool, inspect: inspectTool }
  return { readTools, changeTools }
}

/** Returns the function that runs each of one host's steps, with what its steps share. */
export const createCallStep = (cliContext: CliContext, hostSetup: HostSetup, scriptBoundary: ScriptBoundary) => {
  const { facts, savedStateManager, sessionRecorder } = hostSetup
  const { home } = facts
  const { getStepShells, startStep, failStep } = sessionRecorder
  const { callOrFail } = scriptBoundary

  const claimStepName = createStepNameClaims(home)

  // Share `stepHistory` across the host's steps, because a step checks whether the steps it follows or needs changed.
  // A run also checks whether the steps it follows run on every pass, and a path step checks what earlier ones set.
  const hostContext: HostContext = {
    facts,
    savedStateManager,
    stepHistory: { changedNames: new Set(), ranAlwaysNames: new Set(), pathAttributeClaims: new Map() },
  }

  /**
   * Runs one step: records it, validates its options, runs `handler` with the step's context and those options, and
   * records how it turned out. Returns the value the script gets, or throws the step's failure.
   */
  const callStep = async <K extends StepKind, S extends StepOptionsSchema, T>(
    stepCall: StepCall<K, S>,
    handler: (ctx: HandlerContext<K>, options: HandlerOptions<S["infer"]>) => Promise<Result<HandlerReturn<K, T>>>,
  ): Promise<T> =>
    callOrFail(async () => {
      const { name: stepName, kind, options = {}, optionsSchema } = stepCall

      // Validate the name before recording the step, because the output shows every recorded step by its name.
      const validName = validateInput(stepName, nonEmptyStringSchema, {
        inputLabel: getNamedBy(kind),
        givenTo: kind,
      })
      if (isErr(validName)) return validName

      const startedStep = startStep(validName, kind)
      if (isErr(startedStep)) return startedStep

      const { stepRecord, stepRecorder, finishStep } = startedStep
      cliContext.showRunningStep(stepRecord)

      const nameClaim = claimStepName(validName, kind)
      if (isErr(nameClaim)) {
        failStep(nameClaim)
        return nameClaim
      }

      // Validate `options` after recording the step, so a bad one fails under the step like the step's other inputs.
      const validOptions = validateInput(options, optionsSchema, { inputLabel: "options", givenTo: kind })
      if (isErr(validOptions)) {
        failStep(validOptions)
        return validOptions
      }

      const { shellOptions, handlerOptions } = splitStepOptions(validOptions)
      const { stepShell, getToolShell } = getStepShells(shellOptions, stepRecorder)
      const tools = createTools(callOrFail, getToolShell)
      const ctx: HandlerContext<K> = {
        cli: cliContext,
        host: hostContext,
        step: { name: validName, kind, shell: stepShell, tools, recorder: stepRecorder },
      }

      const handlerReturn = await handler(ctx, handlerOptions)
      if (isErr(handlerReturn)) {
        failStep(handlerReturn)
        return handlerReturn
      }

      finishStep(handlerReturn.status)
      return handlerReturn.value
    })

  return callStep
}
