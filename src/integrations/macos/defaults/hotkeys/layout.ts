// oxlint-disable new-cap - Carbon and Foundation name their functions in PascalCase
import { type } from "arktype"

import type { ObjCBridge, ObjCRef } from "#integrations/macos/jxa.ts"

/** The parts of the JXA bridge that the layout script uses. */
interface LayoutJxa {
  $: {
    (value: string): ObjCRef
    NSMutableData: { dataWithLength: (length: number) => MutableDataRef }
    NSString: { alloc: { initWithDataEncoding: (data: MutableDataRef, encoding: number) => { js: string } } }
    NSUTF16LittleEndianStringEncoding: number
    LMGetKbdType: () => unknown
    TISCopyCurrentASCIICapableKeyboardLayoutInputSource: () => ObjCRef
    TISGetInputSourceProperty: (source: ObjCRef, property: ObjCRef) => { bytes: ObjCRef }
    // oxlint-disable-next-line max-params - UCKeyTranslate takes its arguments positionally
    UCKeyTranslate: (
      layout: ObjCRef,
      keyCode: number,
      action: number,
      modifiers: number,
      keyboardType: number,
      options: number,
      deadKeyState: ObjCRef,
      maxLength: number,
      length: ObjCRef,
      characters: ObjCRef,
    ) => number
  }
  ObjC: ObjCBridge
}

interface MutableDataRef extends ObjCRef {
  mutableBytes: ObjCRef
}

/** What the layout script prints: the code of the key that types each character without Shift, by character. */
export type LayoutKeyCodes = typeof layoutKeyCodesSchema.infer

export const layoutKeyCodesSchema = type("string.json.parse").to({ "[string]": "number" })

/**
 * Returns the code of the key that types each character on this Mac's keyboard layout, by character. Leaves out a
 * character that needs Shift, because macOS stores a hotkey by the character its key types without Shift.
 */
export const lookUpKeyCodes = (jxa: LayoutJxa) => {
  const { $, ObjC } = jxa
  ObjC.import("Carbon")
  ObjC.import("Foundation")
  ObjC.bindFunction("LMGetKbdType", ["unsigned char", []])
  ObjC.bindFunction("TISCopyCurrentASCIICapableKeyboardLayoutInputSource", ["id", []])
  ObjC.bindFunction("TISGetInputSourceProperty", ["id", ["id", "id"]])
  const uint = "unsigned int"
  const keyTranslateArguments = ["void *", "unsigned short", "unsigned short", uint, uint, uint, "void *"]
  ObjC.bindFunction("UCKeyTranslate", ["int", [...keyTranslateArguments, "unsigned long", "void *", "void *"]])

  const source = $.TISCopyCurrentASCIICapableKeyboardLayoutInputSource()
  const layout = $.TISGetInputSourceProperty(source, $("TISPropertyUnicodeKeyLayoutData")).bytes
  const keyboardType = Number($.LMGetKbdType())

  // The values of `kUCKeyActionDisplay` and `kUCKeyTranslateNoDeadKeysMask`, which give the character printed on the key.
  const displayAction = 3
  const noDeadKeys = 1
  const noModifiers = 0
  const toCharacter = (keyCode: number) => {
    const deadKeyState = $.NSMutableData.dataWithLength(4).mutableBytes
    const length = $.NSMutableData.dataWithLength(8).mutableBytes
    const characters = $.NSMutableData.dataWithLength(2)
    const { mutableBytes } = characters
    $.UCKeyTranslate(
      layout,
      keyCode,
      displayAction,
      noModifiers,
      keyboardType,
      noDeadKeys,
      deadKeyState,
      1,
      length,
      mutableBytes,
    )
    return $.NSString.alloc.initWithDataEncoding(characters, $.NSUTF16LittleEndianStringEncoding).js
  }

  const keyCodes: Record<string, number> = {}
  // Go up in key code order because the main keys come before the keypad, which types the same digits.
  for (let keyCode = 0; keyCode < 128; keyCode++) keyCodes[toCharacter(keyCode)] ??= keyCode
  return keyCodes
}
