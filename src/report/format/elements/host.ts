import { styleBold } from "#styles.ts"

/** Formats a block's host name in bold, so each block starts clearly. */
export const hostNameElement = (name: string): string => styleBold(name)
