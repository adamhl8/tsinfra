#!/usr/bin/env bun
import path from "node:path"
import process from "node:process"

import bun, { $ } from "bun"
import type { Result } from "ts-explicit-errors"
import { attempt, err, filterMap, isErr, messageChain } from "ts-explicit-errors"

import type { ShortcutTable } from "#integrations/macos/defaults/hotkeys/shortcut-table.ts"
import { parseShortcutTable, toHotkeyIds } from "#integrations/macos/defaults/hotkeys/shortcut-table.ts"

const KEYBOARD_RESOURCES = "/System/Library/ExtensionKit/Extensions/KeyboardSettings.appex/Contents/Resources"
const SHORTCUT_TABLES = ["en.lproj/DefaultShortcutsTable.xml", "DefaultSpacesShortcuts.xml"]
const IDS_FILE = path.join(import.meta.dir, "ids.json")

const readShortcutTable = async (file: string): Promise<Result<ShortcutTable>> => {
  const tableFile = path.join(KEYBOARD_RESOURCES, file)
  const output = await attempt(async () => $`plutil -convert json -o - ${tableFile}`.quiet().text())
  if (isErr(output)) return err(`failed to read '${tableFile}'`, output)
  const validTable = attempt(() => parseShortcutTable(output))
  if (isErr(validTable)) return err(`failed to parse '${tableFile}'`, validTable)
  return validTable
}

const generateIds = async (): Promise<Result> => {
  const { values: tables, errors } = await filterMap(SHORTCUT_TABLES, readShortcutTable)
  if (errors) return err("failed to read Apple's shortcut tables", errors[0])

  const hotkeyIds = attempt(() => toHotkeyIds(tables.flat()))
  if (isErr(hotkeyIds)) return err("failed to name the hotkeys", hotkeyIds)

  const json = `${JSON.stringify(hotkeyIds, undefined, 2)}\n`
  const writeResult = await attempt(async () => bun.write(IDS_FILE, json))
  if (isErr(writeResult)) return err(`failed to write '${IDS_FILE}'`, writeResult)
}

const main = async (): Promise<number> => {
  const result = await generateIds()
  if (isErr(result)) {
    console.error(messageChain(result))
    return 1
  }

  return 0
}

process.exitCode = await main()
