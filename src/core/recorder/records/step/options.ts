import type { OptionsRecord, OptionsToRecord } from "#core/recorder/records/options.ts"
import type { ValidEnsureOptions } from "#core/session/handlers/ensure/options.ts"
import type { FileOptions } from "#core/session/handlers/file/options.ts"
import type { LinkOptions } from "#core/session/handlers/link/options.ts"
import type { ValidManualOptions } from "#core/session/handlers/manual/options.ts"
import type { InputOptions, MaskOptions } from "#core/session/handlers/shared/options/command.ts"
import type { StepShellOptions } from "#core/session/handlers/shared/options/step.ts"

/**
 * Every option a step's record can hold, as its handler gives it: the shell options, then the step's own options that
 * the report shows.
 */
export interface RecordableStepOptions
  extends
    StepShellOptions,
    Pick<FileOptions, "secret" | "overwrite">,
    Pick<LinkOptions, "force">,
    Partial<Pick<ValidEnsureOptions, "verify">>,
    Partial<Pick<ValidManualOptions, "autoVerify">>,
    InputOptions,
    MaskOptions {
  /** `validate`'s command, which the handler builds from the function the script passed. */
  validate?: string
}

/** What a step's `recordOptions` takes. */
export type StepOptionsToRecord = OptionsToRecord<RecordableStepOptions>

/** The options a step's record holds. */
export type StepOptionsRecord = OptionsRecord<RecordableStepOptions>
