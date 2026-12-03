import { regex } from "arkregex"
import { type } from "arktype"

const OCTAL_RADIX = 8

declare const MODE_BITS_BRAND: unique symbol

/**
 * A file's mode bits: its permission bits, and the setuid, setgid, and sticky bits, like `0o4755`. Only `toModeBits`
 * makes one, so a plain number like a uid can't stand in.
 */
export type ModeBits = number & { readonly [MODE_BITS_BRAND]: true }
// oxlint-disable-next-line typescript/no-unsafe-type-assertion - a brand exists only in the types, so only `as` can make one
export const toModeBits = (bits: number): ModeBits => bits as ModeBits

/** Parses a mode written in octal, like `644`, into its bits. */
const parseOctalMode = (text: string): ModeBits => toModeBits(Number.parseInt(text, OCTAL_RADIX))

type OctalDigit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7"

/** A mode in octal, like `"644"`, or `"4755"` with setuid. */
export type OctalMode =
  | `${OctalDigit}${OctalDigit}${OctalDigit}`
  | `${OctalDigit}${OctalDigit}${OctalDigit}${OctalDigit}`

// Give `OCTAL_MODE_PATTERN` its type with `regex.as`, because `regex` can't infer `[0-7]{3,4}` and refuses the pattern.
export const OCTAL_MODE_PATTERN = regex.as<OctalMode>("^[0-7]{3,4}$", "v")

// Allow fewer than three digits, because GNU and busybox `stat` print mode `044` as `44`.
const STAT_MODE_PATTERN = /^[0-7]{1,4}$/v

/** Parses an octal mode as `stat` prints it, like `644` or `44`, into its mode bits. */
export const statModeSchema = type(STAT_MODE_PATTERN).pipe(parseOctalMode)

// Allow `s` and `S` in an `x` slot for setuid and setgid, and `t` and `T` for the sticky bit, like `ls -l` prints them.
// oxlint-disable-next-line unicorn/prefer-string-raw - `regex` infers no type from `String.raw`
export const SYMBOLIC_MODE_PATTERN = regex("^[r\\-][w\\-][xsS\\-][r\\-][w\\-][xsS\\-][r\\-][w\\-][xtT\\-]$", "v")

/** A mode the way `ls -l` prints it, like `"rw-r--r--"`: read, write, and execute for the owner, the group, and others. */
export type SymbolicMode = typeof SYMBOLIC_MODE_PATTERN.infer

/** A file's mode, in octal like `"644"`, or symbolic like `"rw-r--r--"`. */
export type FileMode = OctalMode | SymbolicMode

/** Owner reads and writes, everyone else reads. The usual mode for a config file. Octal `644`. */
export const PUBLIC_FILE_MODE = "rw-r--r--" satisfies SymbolicMode
/**
 * Owner reads and writes, the group reads, others get nothing. For a secret a service reads through its group. Octal
 * `640`.
 */
export const GROUP_FILE_MODE = "rw-r-----" satisfies SymbolicMode
/** Only the owner reads and writes. For keys, tokens, and other secrets. Octal `600`. */
export const PRIVATE_FILE_MODE = "rw-------" satisfies SymbolicMode
/** Owner reads, writes, and runs it, everyone else reads and runs it. For a script or a binary. Octal `755`. */
export const PUBLIC_EXECUTABLE_MODE = "rwxr-xr-x" satisfies SymbolicMode
/** Owner reads, writes, and runs it, the group reads and runs it, others get nothing. Octal `750`. */
export const GROUP_EXECUTABLE_MODE = "rwxr-x---" satisfies SymbolicMode
/** Only the owner reads, writes, and runs it. Octal `700`. */
export const PRIVATE_EXECUTABLE_MODE = "rwx------" satisfies SymbolicMode
/** Owner lists, writes, and enters it, everyone else lists and enters it. The usual mode for a directory. Octal `755`. */
export const PUBLIC_DIRECTORY_MODE = "rwxr-xr-x" satisfies SymbolicMode
/** Owner lists, writes, and enters it, the group lists and enters it, others get nothing. Octal `750`. */
export const GROUP_DIRECTORY_MODE = "rwxr-x---" satisfies SymbolicMode
/** Only the owner lists, writes, and enters it. Octal `700`. */
export const PRIVATE_DIRECTORY_MODE = "rwx------" satisfies SymbolicMode

const PERMISSION_LETTERS = "rwx"
// Index the setuid, setgid, and sticky bits by triple: owner, group, others.
const SPECIAL_BITS = [
  { bit: 0o4000, letter: "s" },
  { bit: 0o2000, letter: "s" },
  { bit: 0o1000, letter: "t" },
]
const SPECIAL_CHARS = "sStT"
// Treat `S` and `T` as a special bit without execute, the way `ls -l` prints it.
const SPECIAL_WITHOUT_EXECUTE = "ST"
const TRIPLE_LENGTH = 3
const SYMBOLIC_LENGTH = 9
const OCTAL_MODE_WIDTH = 3

// Use arithmetic, because the lint config bans bitwise operators.
// Each bit is a distinct power of 2, so adding bits never carries.
const hasBit = (bits: number, bit: number) => Math.floor(bits / bit) % 2 === 1

// Return a plain `boolean`, because narrowing `FileMode` by every symbolic mode slows the whole type check.
const isSymbolicMode = (mode: FileMode): boolean => SYMBOLIC_MODE_PATTERN.test(mode)

/** Parses `mode`, in octal or symbolic form, into its mode bits. */
export const parseFileMode = (mode: FileMode): ModeBits => {
  if (!isSymbolicMode(mode)) return parseOctalMode(mode)

  let bits = 0
  // oxlint-disable-next-line typescript/no-misused-spread - `mode` matched `SYMBOLIC_MODE_PATTERN`, so it's all ASCII
  for (const [index, char] of [...mode].entries()) {
    const permissionBit = 2 ** (SYMBOLIC_LENGTH - 1 - index)
    const isGranted = char !== "-" && !SPECIAL_WITHOUT_EXECUTE.includes(char)
    if (isGranted) bits += permissionBit

    const specialBit = SPECIAL_BITS[Math.floor(index / TRIPLE_LENGTH)]
    if (specialBit && SPECIAL_CHARS.includes(char)) bits += specialBit.bit
  }
  return toModeBits(bits)
}

/** Returns mode bits in octal, like `644`, or `4755` with setuid. */
export const toOctalMode = (bits: ModeBits) => bits.toString(OCTAL_RADIX).padStart(OCTAL_MODE_WIDTH, "0")

/** Returns mode bits the way `ls -l` prints them, like `rw-r--r--`. */
export const toSymbolicMode = (bits: ModeBits) =>
  Array.from({ length: SYMBOLIC_LENGTH }, (_, index) => {
    const tripleIndex = Math.floor(index / TRIPLE_LENGTH)
    const slot = index % TRIPLE_LENGTH
    const isGranted = hasBit(bits, 2 ** (SYMBOLIC_LENGTH - 1 - index))
    const letter = PERMISSION_LETTERS[slot] ?? "-"

    const isExecuteSlot = slot === TRIPLE_LENGTH - 1
    const specialBit = SPECIAL_BITS[tripleIndex]
    const hasSpecialBit = isExecuteSlot && specialBit !== undefined && hasBit(bits, specialBit.bit)
    if (hasSpecialBit) return isGranted ? specialBit.letter : specialBit.letter.toUpperCase()

    return isGranted ? letter : "-"
  }).join("")
