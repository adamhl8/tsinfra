import path from "node:path"

import { type } from "arktype"

import type { HomeDirectory } from "#core/hosts/prepare/host-details/facts/home.ts"

// Refuse a relative path, because it would land wherever the shell starts. This also refuses `~user/`.
const ABSOLUTE_PATH_PATTERN = /^(?:\/|~(?:\/|$))/v

export const absolutePathSchema = type(ABSOLUTE_PATH_PATTERN).describe("an absolute path, starting with / or ~/")

// Refuse a `..` segment, because the host resolves it through symlinks, and `resolvePath` resolves it as text.
export const noParentSegmentSchema = type("string").narrow(
  (writtenPath, ctx) => !writtenPath.split("/").includes("..") || ctx.mustBe("a path without a '..' segment"),
)

/**
 * Replaces a leading `~/` or a bare `~` in `writtenPath` with `home`, the SSH user's home directory, then normalizes it
 * without a trailing `/`.
 *
 * It takes any string, because a step's name is claimed before its path is validated.
 */
export const resolvePath = (writtenPath: string, home: HomeDirectory): string => {
  const isHomePath = writtenPath === "~" || writtenPath.startsWith("~/")
  const homeResolvedPath = isHomePath ? `${home}${writtenPath.slice(1)}` : writtenPath

  const normalizedPath = path.posix.normalize(homeResolvedPath)
  const hasTrailingSlash = normalizedPath.length > 1 && normalizedPath.endsWith("/")
  return hasTrailingSlash ? normalizedPath.slice(0, -1) : normalizedPath
}
